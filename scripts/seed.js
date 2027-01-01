import { pathToFileURL } from "node:url";
import mongoose from "mongoose";
import { Product } from "../src/models.js";
import { catalogue } from "./catalogue.js";

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

/** True only when every host in the connection string is this machine. */
export function isLocalDatabase(uri = "") {
    const match = /^mongodb:\/\/([^/?]+)/.exec(uri);
    if (!match) return false;

    return match[1]
        .slice(match[1].lastIndexOf("@") + 1)
        .split(",")
        .every((host) => LOCAL_HOSTS.has(host.replace(/:\d+$/, "")));
}

/** Adds or updates the demo products by name. Never deletes anything. */
export async function seedProducts() {
    await Product.bulkWrite(
        catalogue.map((product) => ({
            updateOne: {
                filter: { name: product.name },
                update: { $set: product },
                upsert: true,
            },
        }))
    );
}

async function main() {
    const uri = process.env.DB_CONN;

    if (!uri) throw new Error("DB_CONN is not set");
    if (!isLocalDatabase(uri) && !process.argv.includes("--force")) {
        throw new Error(
            "DB_CONN is not a local database. Pass --force to seed it anyway."
        );
    }

    await mongoose.connect(uri, { serverSelectionTimeoutMS: 10_000 });
    await seedProducts();
    await mongoose.disconnect();
    console.log(`Seeded ${catalogue.length} products`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
    main().catch((error) => {
        console.error(`Seed failed: ${error.message}`);
        process.exit(1);
    });
}
