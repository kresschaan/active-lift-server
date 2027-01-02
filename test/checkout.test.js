import mongoose from "mongoose";
import request from "supertest";
import { beforeEach, describe, expect, it } from "vitest";
import { Order, Product } from "../src/models.js";
import { WEBHOOK_SECRET, buildApp, customer, useDatabase } from "./helpers.js";

useDatabase();

let app, stripe, logger, whey, creatine;

beforeEach(async () => {
    ({ app, stripe, logger } = buildApp());
    [whey, creatine] = await Product.create([
        { name: "Whey", price: 19.99, variant: ["Vanilla", "Chocolate"] },
        { name: "Creatine", price: 0.29 },
    ]);
});

const cart = (overrides = {}) => ({
    items: [
        { productId: whey.id, variant: "Vanilla", quantity: 2 },
        { productId: creatine.id, quantity: 3 },
    ],
    shippingOption: "Delivery",
    ...overrides,
});

// 2 x 19.99 + 3 x 0.29
const SUBTOTAL = 4085;

const createIntent = (body) =>
    request(app).post("/create-payment-intent").send(body);
const createOrder = (body) => request(app).post("/create-orders").send(body);

async function placeOrder() {
    await createIntent(cart());
    const res = await createOrder({
        ...cart(),
        ...customer,
        paymentIntentId: "pi_1",
    });
    return res.body;
}

describe("POST /create-payment-intent", () => {
    it("charges the database price and returns only the secret and totals", async () => {
        const res = await createIntent(cart());

        expect(res.status).toBe(200);
        expect(res.body).toEqual({
            clientSecret: "pi_1_secret_test",
            totals: {
                subtotalCents: SUBTOTAL,
                shippingCents: 3000,
                taxCents: 0,
                totalCents: SUBTOTAL + 3000,
            },
        });
        // An exact match, because Stripe rejects parameters it has removed.
        expect(stripe.paymentIntents.create).toHaveBeenCalledWith({
            amount: SUBTOTAL + 3000,
            currency: "usd",
            allowed_payment_method_types: ["card"],
        });
    });

    it("ignores an amount or price sent by the client", async () => {
        const body = cart({
            amount: 50,
            total: 0.5,
            shippingOption: "Pick Up",
        });
        body.items[0].price = 0.01;
        await createIntent(body);

        expect(stripe.paymentIntents.create.mock.calls[0][0].amount).toBe(
            SUBTOTAL
        );
    });

    it("rejects the amount-only body the previous storefront sent", async () => {
        const res = await createIntent({ amount: 50 });
        expect(res.status).toBe(400);
        expect(stripe.paymentIntents.create).not.toHaveBeenCalled();
    });

    it.each([0, -1, 1.5, 100, "2"])("rejects quantity %s", async (quantity) => {
        const res = await createIntent(
            cart({ items: [{ productId: creatine.id, quantity }] })
        );
        expect(res.status).toBe(400);
    });

    it("rejects an empty cart and an unknown shipping option", async () => {
        expect((await createIntent(cart({ items: [] }))).status).toBe(400);
        expect(
            (await createIntent(cart({ shippingOption: "Free" }))).status
        ).toBe(400);
    });

    it("rejects products and varieties that do not exist", async () => {
        const unknown = new mongoose.Types.ObjectId().toString();

        for (const item of [
            { productId: unknown, quantity: 1 },
            { productId: whey.id, variant: "Mint", quantity: 1 },
            { productId: whey.id, quantity: 1 },
            { productId: creatine.id, variant: "Mint", quantity: 1 },
        ]) {
            const res = await createIntent(cart({ items: [item] }));
            expect(res.status).toBe(409);
        }
    });

    it("does not leak the provider's error", async () => {
        stripe.paymentIntents.create.mockRejectedValue(
            new Error("Invalid API Key provided: sk_test_x")
        );
        const res = await createIntent(cart());

        expect(res.status).toBe(502);
        expect(JSON.stringify(res.body)).not.toContain("sk_test");
        expect(JSON.stringify(logger.error.mock.calls)).not.toContain(
            "sk_test"
        );
    });
});

describe("POST /create-orders", () => {
    it("stores server totals and drops fields the client should not set", async () => {
        await createIntent(cart());
        const res = await createOrder({
            ...cart(),
            ...customer,
            paymentIntentId: "pi_1",
            status: "paid",
            totalCents: 1,
            isAdmin: true,
        });

        expect(res.status).toBe(201);
        expect(Object.keys(res.body).sort()).toEqual(["accessToken", "id"]);

        const order = await Order.findById(res.body.id)
            .select("+accessTokenHash")
            .lean();
        expect(order).toMatchObject({
            status: "pending",
            totalCents: SUBTOTAL + 3000,
            zip: "01089",
            phone: customer.phone,
        });
        expect(order.items[0]).toMatchObject({
            name: "Whey",
            unitPriceCents: 1999,
            quantity: 2,
        });
        expect(order).not.toHaveProperty("isAdmin");
        expect(order.accessTokenHash).not.toBe(res.body.accessToken);
    });

    it("refuses an order that does not match the payment amount", async () => {
        await createIntent(cart({ items: [cart().items[1]] }));
        const res = await createOrder({
            ...cart(),
            ...customer,
            paymentIntentId: "pi_1",
        });

        expect(res.status).toBe(409);
        expect(await Order.countDocuments()).toBe(0);
    });

    it("allows one order per payment", async () => {
        await placeOrder();
        const res = await createOrder({
            ...cart(),
            ...customer,
            paymentIntentId: "pi_1",
        });

        expect(res.status).toBe(409);
        expect(await Order.countDocuments()).toBe(1);
    });

    it("names the invalid fields", async () => {
        const res = await createOrder({
            ...cart(),
            ...customer,
            email: "nope",
            zip: { $gt: "" },
            paymentIntentId: "pi_1",
        });
        expect(res.status).toBe(400);
        expect(res.body.details.map((detail) => detail.field).sort()).toEqual([
            "email",
            "zip",
        ]);
    });
});

describe("GET /orders/:id", () => {
    it("returns the order to the holder of its token, without the email", async () => {
        const { id, accessToken } = await placeOrder();
        const res = await request(app)
            .get(`/orders/${id}`)
            .set("Authorization", `Bearer ${accessToken}`);

        expect(res.status).toBe(200);
        expect(res.headers["cache-control"]).toBe("no-store");
        expect(res.body).toMatchObject({ id, status: "pending", zip: "01089" });
        for (const field of ["email", "accessTokenHash", "paymentIntentId"]) {
            expect(res.body).not.toHaveProperty(field);
        }
    });

    it("gives the same answer for a missing token, a wrong token and a missing order", async () => {
        const { id } = await placeOrder();
        const other = new mongoose.Types.ObjectId();
        const answers = await Promise.all([
            request(app).get(`/orders/${id}`),
            request(app)
                .get(`/orders/${id}`)
                .set("Authorization", "Bearer wrong"),
            request(app)
                .get(`/orders/${other}`)
                .set("Authorization", "Bearer wrong"),
        ]);

        for (const res of answers) {
            expect(res.status).toBe(404);
            expect(res.body).toEqual({ error: "Order not found" });
        }
    });

    it("does not serve orders saved before tokens existed", async () => {
        const { insertedId } = await Order.collection.insertOne({
            firstName: "Old",
        });
        const res = await request(app)
            .get(`/orders/${insertedId}`)
            .set("Authorization", "Bearer undefined");
        expect(res.status).toBe(404);
    });
});

describe("POST /stripe-webhook", () => {
    const send = (event, secret = WEBHOOK_SECRET) => {
        const payload = JSON.stringify(event);
        return request(app)
            .post("/stripe-webhook")
            .set("Content-Type", "application/json")
            .set(
                "Stripe-Signature",
                stripe.webhooks.generateTestHeaderString({ payload, secret })
            )
            .send(payload);
    };

    const succeeded = (amount = SUBTOTAL + 3000, id = "pi_1") => ({
        id: "evt_1",
        object: "event",
        type: "payment_intent.succeeded",
        data: { object: { id, amount_received: amount } },
    });

    it("marks the order paid once, however often the event arrives", async () => {
        const { id } = await placeOrder();

        expect((await send(succeeded())).status).toBe(200);
        const first = await Order.findById(id).lean();
        expect(first.status).toBe("paid");

        expect((await send(succeeded())).status).toBe(200);
        const second = await Order.findById(id).lean();
        expect(second.paidAt).toEqual(first.paidAt);
        expect(second.updatedAt).toEqual(first.updatedAt);
        expect(logger.error).not.toHaveBeenCalled();
    });

    it("rejects a bad signature", async () => {
        const { id } = await placeOrder();
        const res = await send(succeeded(), "whsec_someone_else");

        expect(res.status).toBe(400);
        expect((await Order.findById(id)).status).toBe("pending");
    });

    it("logs, and does not mark paid, when the amount is wrong", async () => {
        const { id } = await placeOrder();
        expect((await send(succeeded(50))).status).toBe(200);
        expect((await Order.findById(id)).status).toBe("pending");
        expect(logger.error).toHaveBeenCalledOnce();
    });

    it("ignores other event types", async () => {
        const { id } = await placeOrder();
        await send({ ...succeeded(), type: "payment_intent.created" });
        expect((await Order.findById(id)).status).toBe("pending");
    });

    it("refuses events when no signing secret is configured", async () => {
        ({ app, stripe } = buildApp({ stripeWebhookSecret: undefined }));
        expect((await send(succeeded())).status).toBe(503);
    });
});
