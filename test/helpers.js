import { MongoMemoryServer } from "mongodb-memory-server";
import mongoose from "mongoose";
import Stripe from "stripe";
import { afterAll, beforeAll, beforeEach, vi } from "vitest";
import { createApp } from "../src/app.js";
import { Order, Product } from "../src/models.js";

export const WEBHOOK_SECRET = "whsec_test_only";
export const ADMIN_API_KEY = "test-only-admin-key-0123456789abcdef";

/** Starts an in-memory MongoDB for the file and empties it before each test. */
export function useDatabase() {
    let mongod;

    beforeAll(async () => {
        mongod = await MongoMemoryServer.create();
        await mongoose.connect(mongod.getUri());
        await Order.init();
    });

    beforeEach(async () => {
        await Promise.all([Product.deleteMany(), Order.deleteMany()]);
    });

    afterAll(async () => {
        await mongoose.disconnect();
        await mongod.stop();
    });
}

/**
 * Keeps payment intents in memory. Webhook signing uses the real Stripe
 * library, which needs no network.
 */
export function createFakeStripe() {
    const intents = new Map();

    return {
        webhooks: new Stripe("sk_test_unused").webhooks,
        paymentIntents: {
            create: vi.fn(async ({ amount }) => {
                const id = `pi_${intents.size + 1}`;
                const intent = {
                    id,
                    amount,
                    client_secret: `${id}_secret_test`,
                    status: "requires_payment_method",
                };
                intents.set(id, intent);
                return intent;
            }),
            retrieve: vi.fn(async (id) => {
                if (!intents.has(id)) throw new Error("No such payment intent");
                return intents.get(id);
            }),
        },
    };
}

export function buildApp(overrides = {}) {
    const stripe = createFakeStripe();
    const logger = { error: vi.fn() };
    const app = createApp({
        stripe,
        logger,
        corsOrigins: ["https://shop.example"],
        adminApiKey: ADMIN_API_KEY,
        stripeWebhookSecret: WEBHOOK_SECRET,
        writeLimit: 1000,
        ...overrides,
    });

    return { app, stripe, logger };
}

export const customer = {
    firstName: "Alex",
    lastName: "Sample",
    email: "alex@example.com",
    phone: "+1 555 010 0199",
    streetAdd1: "1 Example Street",
    city: "Springfield",
    state: "MA",
    zip: "01089",
};
