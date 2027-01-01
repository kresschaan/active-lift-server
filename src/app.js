import cors from "cors";
import express from "express";
import { rateLimit } from "express-rate-limit";
import helmet from "helmet";
import mongoose from "mongoose";
import { errorHandler, notFound } from "./errors.js";
import { checkoutRoutes } from "./routes/checkout.js";
import { productRoutes } from "./routes/products.js";
import { stripeWebhook } from "./routes/stripeWebhook.js";

/**
 * Builds the app without connecting to anything or opening a port, so tests can
 * supply a fake Stripe client and an in-memory database.
 */
export function createApp({
    stripe,
    corsOrigins,
    adminApiKey,
    stripeWebhookSecret,
    trustProxyHops = 0,
    writeLimit = 20,
    logger = console,
}) {
    const app = express();

    app.set("trust proxy", trustProxyHops);
    app.use(helmet());
    app.use(cors({ origin: corsOrigins }));

    app.get("/health", (req, res) => {
        const connected = mongoose.connection.readyState === 1;
        res.status(connected ? 200 : 503).json({
            status: connected ? "ok" : "unavailable",
        });
    });

    // Registered before express.json(), which would consume the raw body.
    app.post(
        "/stripe-webhook",
        express.raw({ type: "application/json", limit: "1mb" }),
        stripeWebhook({ stripe, webhookSecret: stripeWebhookSecret, logger })
    );

    app.use(express.json({ limit: "20kb" }));

    const writeLimiter = rateLimit({
        windowMs: 15 * 60 * 1000,
        limit: writeLimit,
        standardHeaders: "draft-8",
        legacyHeaders: false,
        message: { error: "Too many requests. Please try again later." },
    });

    app.use(productRoutes({ adminApiKey }));
    app.use(checkoutRoutes({ stripe, logger, writeLimiter }));

    app.use(notFound);
    app.use(errorHandler(logger));

    return app;
}
