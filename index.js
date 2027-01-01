import mongoose from "mongoose";
import Stripe from "stripe";
import { createApp } from "./src/app.js";
import { loadConfig } from "./src/config.js";

const SHUTDOWN_TIMEOUT_MS = 10_000;

async function start() {
    const config = loadConfig();

    // Connect first: a process that cannot reach its database should fail the
    // deploy, not accept traffic.
    await mongoose.connect(config.dbUri, { serverSelectionTimeoutMS: 10_000 });

    const app = createApp({
        ...config,
        stripe: new Stripe(config.stripeSecretKey),
    });
    const server = app.listen(config.port, (error) => {
        if (error) return fail(error);
        console.log(`Active Lift API listening on port ${config.port}`);
    });

    const shutdown = (signal) => {
        console.log(`${signal} received, shutting down`);
        setTimeout(() => process.exit(1), SHUTDOWN_TIMEOUT_MS).unref();
        server.close(async () => {
            await mongoose.disconnect();
            process.exit(0);
        });
    };

    process.once("SIGTERM", shutdown);
    process.once("SIGINT", shutdown);
}

function fail(error) {
    // The message only: a driver error object can include connection details.
    console.error(`Startup failed: ${error.message}`);
    process.exit(1);
}

start().catch(fail);
