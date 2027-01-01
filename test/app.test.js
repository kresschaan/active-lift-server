import request from "supertest";
import { describe, expect, it } from "vitest";
import { isLocalDatabase, seedProducts } from "../scripts/seed.js";
import { catalogue } from "../scripts/catalogue.js";
import { loadConfig } from "../src/config.js";
import { Product } from "../src/models.js";
import { buildApp, useDatabase } from "./helpers.js";

useDatabase();

describe("app", () => {
    it("reports health", async () => {
        const res = await request(buildApp().app).get("/health");
        expect(res.status).toBe(200);
        expect(res.body).toEqual({ status: "ok" });
    });

    it("allows listed origins only and sets security headers", async () => {
        const { app } = buildApp();
        const allowed = await request(app)
            .get("/products")
            .set("Origin", "https://shop.example");
        const blocked = await request(app)
            .get("/products")
            .set("Origin", "https://evil.example");

        expect(allowed.headers["access-control-allow-origin"]).toBe(
            "https://shop.example"
        );
        expect(blocked.headers).not.toHaveProperty(
            "access-control-allow-origin"
        );
        expect(allowed.headers["x-content-type-options"]).toBe("nosniff");
        expect(allowed.headers).not.toHaveProperty("x-powered-by");
    });

    it("answers unknown routes, broken JSON and large bodies with JSON", async () => {
        const { app } = buildApp();
        const post = (body) =>
            request(app)
                .post("/create-orders")
                .set("Content-Type", "application/json")
                .send(body);

        expect((await request(app).get("/nope")).status).toBe(404);

        const broken = await post("{");
        expect(broken.status).toBe(400);
        expect(broken.body).toEqual({ error: "Malformed request" });

        const large = await post(JSON.stringify({ a: "x".repeat(30000) }));
        expect(large.status).toBe(413);
    });

    it("limits how often checkout endpoints can be called", async () => {
        const { app } = buildApp({ writeLimit: 2 });
        const statuses = [];
        for (let i = 0; i < 3; i++) {
            const res = await request(app).post("/create-orders").send({});
            statuses.push(res.status);
        }
        expect(statuses).toEqual([400, 400, 429]);
        expect((await request(app).get("/products")).status).toBe(200);
    });
});

describe("loadConfig", () => {
    const env = { DB_CONN: "mongodb://localhost/x", STRIPE_SECRET_KEY: "k" };

    it("applies defaults that suit the existing deployment", () => {
        expect(loadConfig(env)).toMatchObject({
            port: 3010,
            adminApiKey: undefined,
            corsOrigins: [
                "https://active-lift-website-project.vercel.app",
                "http://localhost:5173",
            ],
        });
    });

    it("names bad variables without printing their values", () => {
        const load = () =>
            loadConfig({ DB_CONN: "", ADMIN_API_KEY: "short-secret" });
        expect(load).toThrow(/DB_CONN.*STRIPE_SECRET_KEY.*ADMIN_API_KEY/s);
        expect(load).not.toThrow(/short-secret/);
    });
});

describe("seed", () => {
    it.each([
        ["mongodb://127.0.0.1:27017/shop", true],
        ["mongodb://user:pw@localhost/shop", true],
        ["mongodb://[::1]:27017/shop", true],
        ["mongodb+srv://localhost/shop", false],
        ["mongodb://user:localhost@db.example.com/shop", false],
        ["mongodb://localhost,db.example.com/shop", false],
        ["mongodb://localhost.example.com/shop", false],
        ["", false],
    ])("treats %s as local: %s", (uri, expected) => {
        expect(isLocalDatabase(uri)).toBe(expected);
    });

    it("can run twice without duplicating or deleting products", async () => {
        await Product.create({ name: "Existing", price: 1 });
        await seedProducts();
        await seedProducts();
        expect(await Product.countDocuments()).toBe(catalogue.length + 1);
    });
});
