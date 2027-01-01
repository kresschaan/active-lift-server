import mongoose from "mongoose";
import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import { Product } from "../src/models.js";
import { ADMIN_API_KEY, buildApp, useDatabase } from "./helpers.js";

useDatabase();

const validProduct = {
    name: "Whey",
    price: 19.99,
    image: ["/images/whey.jpg"],
    brand: "SAN",
    category: "Whey Protein",
};

describe("GET /products", () => {
    it("lists products, including brand and category for the shop filters", async () => {
        await Product.create(validProduct);
        const res = await request(buildApp().app).get("/products");

        expect(res.status).toBe(200);
        expect(res.body).toHaveLength(1);
        expect(res.body[0]).toMatchObject(validProduct);
        expect(res.body[0]).not.toHaveProperty("__v");
    });

    it("hides the cause of a database failure", async () => {
        const { app, logger } = buildApp();
        const find = vi.spyOn(Product, "find").mockImplementation(() => {
            throw new Error("connection to internal-host lost");
        });
        const res = await request(app).get("/products");
        find.mockRestore();

        expect(res.status).toBe(500);
        expect(res.body).toEqual({ error: "Internal server error" });
        expect(logger.error).toHaveBeenCalledOnce();
    });
});

describe("GET /products/:id", () => {
    it("returns one product", async () => {
        const product = await Product.create(validProduct);
        const res = await request(buildApp().app).get(
            `/products/${product.id}`
        );
        expect(res.body.name).toBe("Whey");
    });

    it("answers 404 for an unknown id instead of leaving the request open", async () => {
        const id = new mongoose.Types.ObjectId();
        const res = await request(buildApp().app).get(`/products/${id}`);
        expect(res.status).toBe(404);
    });

    it("answers 400 for a malformed id", async () => {
        const res = await request(buildApp().app).get("/products/nope");
        expect(res.status).toBe(400);
    });
});

describe("POST /create-products", () => {
    const post = (app, body, key) => {
        const req = request(app).post("/create-products");
        if (key) req.set("X-API-Key", key);
        return req.send(body);
    };

    it("creates a product for the admin key and ignores unknown fields", async () => {
        const res = await post(
            buildApp().app,
            { ...validProduct, _id: "a".repeat(24), featured: true },
            ADMIN_API_KEY
        );

        expect(res.status).toBe(201);
        expect(res.body.id).not.toBe("a".repeat(24));
        const saved = await Product.findById(res.body.id).lean();
        expect(saved).toMatchObject(validProduct);
        expect(saved).not.toHaveProperty("featured");
    });

    it.each([undefined, "wrong-key"])("rejects key %s", async (key) => {
        const res = await post(buildApp().app, validProduct, key);
        expect(res.status).toBe(401);
        expect(await Product.countDocuments()).toBe(0);
    });

    it("stays closed when no key is configured", async () => {
        const { app } = buildApp({ adminApiKey: undefined });
        const res = await post(app, validProduct, "undefined");
        expect(res.status).toBe(401);
    });

    it.each([
        [{ ...validProduct, price: -1 }, "price"],
        [{ ...validProduct, price: 1.999 }, "price"],
        [{ ...validProduct, name: "" }, "name"],
        [{ ...validProduct, image: ["javascript:alert(1)"] }, "image.0"],
    ])("rejects invalid input %#", async (body, field) => {
        const res = await post(buildApp().app, body, ADMIN_API_KEY);
        expect(res.status).toBe(400);
        expect(res.body.details[0].field).toBe(field);
    });
});
