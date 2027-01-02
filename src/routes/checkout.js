import { Router } from "express";
import { z } from "zod";
import { HttpError, objectId, parse } from "../errors.js";
import { Order } from "../models.js";
import { cartSchema, priceCart } from "../pricing.js";
import { createToken, secretsMatch, sha256 } from "../secrets.js";

const text = (max) => z.string().trim().min(1).max(max);

const orderSchema = cartSchema.extend({
    paymentIntentId: z.string().regex(/^pi_\w{1,250}$/),
    firstName: text(50),
    lastName: text(50),
    email: z.email().max(254),
    phone: z
        .string()
        .trim()
        .regex(/^\+?[\d\s().-]{7,20}$/, "Must be a valid phone number"),
    streetAdd1: text(100),
    streetAdd2: z.string().trim().max(100).default(""),
    city: text(50),
    state: text(50),
    zip: z
        .string()
        .trim()
        .regex(/^[a-z\d][a-z\d\s-]{2,9}$/i, "Must be a valid postal code"),
});

/** The fields the confirmation page shows, and nothing else. */
const toOrderResponse = (order) => ({
    id: order._id,
    status: order.status,
    createdAt: order.createdAt,
    firstName: order.firstName,
    lastName: order.lastName,
    phone: order.phone,
    streetAdd1: order.streetAdd1,
    streetAdd2: order.streetAdd2,
    city: order.city,
    state: order.state,
    zip: order.zip,
    shippingOption: order.shippingOption,
    items: order.items.map(({ name, variant, quantity, unitPriceCents }) => ({
        name,
        variant,
        quantity,
        unitPriceCents,
    })),
    subtotalCents: order.subtotalCents,
    shippingCents: order.shippingCents,
    taxCents: order.taxCents,
    totalCents: order.totalCents,
});

export function checkoutRoutes({ stripe, logger, writeLimiter }) {
    const router = Router();

    const callStripe = async (request) => {
        try {
            return await request();
        } catch (error) {
            logger.error(
                `Stripe request failed: ${error.type ?? error.name} ${error.code ?? ""}`
            );
            throw new HttpError(
                502,
                "The payment provider could not be reached. Please try again."
            );
        }
    };

    router.post("/create-payment-intent", writeLimiter, async (req, res) => {
        const { totals } = await priceCart(parse(cartSchema, req.body));

        const paymentIntent = await callStripe(() =>
            stripe.paymentIntents.create({
                amount: totals.totalCents,
                currency: "usd",
                allowed_payment_method_types: ["card"],
            })
        );

        res.json({ clientSecret: paymentIntent.client_secret, totals });
    });

    router.post("/create-orders", writeLimiter, async (req, res) => {
        const { items, shippingOption, paymentIntentId, ...customer } = parse(
            orderSchema,
            req.body
        );
        const { lines, totals } = await priceCart({ items, shippingOption });
        const paymentIntent = await callStripe(() =>
            stripe.paymentIntents.retrieve(paymentIntentId)
        );

        // The order must describe exactly what Stripe is about to charge.
        if (
            paymentIntent.amount !== totals.totalCents ||
            paymentIntent.status !== "requires_payment_method"
        ) {
            throw new HttpError(
                409,
                "Your cart or its prices changed. Please restart checkout."
            );
        }

        const accessToken = createToken();

        try {
            const order = await Order.create({
                ...customer,
                ...totals,
                shippingOption,
                items: lines,
                paymentIntentId,
                accessTokenHash: sha256(accessToken),
            });
            // The only time the token is readable. The database keeps its hash.
            res.status(201).json({ id: order.id, accessToken });
        } catch (error) {
            if (error.code === 11000) {
                throw new HttpError(
                    409,
                    "An order already exists for this payment. Please restart checkout."
                );
            }
            throw error;
        }
    });

    router.get("/orders/:id", async (req, res) => {
        const id = parse(objectId, req.params.id);
        const token = req.get("authorization")?.replace(/^Bearer /i, "");
        const order = await Order.findById(id)
            .select("+accessTokenHash")
            .lean();

        // One answer for "missing" and "not yours", so ids cannot be probed.
        if (
            !order ||
            !token ||
            !secretsMatch(sha256(token), order.accessTokenHash)
        ) {
            throw new HttpError(404, "Order not found");
        }

        res.set("Cache-Control", "no-store").json(toOrderResponse(order));
    });

    return router;
}
