import { Router } from "express";
import { z } from "zod";
import { HttpError, objectId, parse } from "../errors.js";
import { Product } from "../models.js";
import { secretsMatch } from "../secrets.js";

const text = (max) => z.string().trim().max(max);

const newProductSchema = z.object({
    name: text(120).min(1),
    desc_title: text(200).optional(),
    description: text(5000).optional(),
    brand: text(60).optional(),
    category: text(60).optional(),
    price: z.number().positive().max(100000).multipleOf(0.01),
    review: text(200).optional(),
    image: z
        .array(
            text(500).regex(/^(\/|https:\/\/)/, "Must be a path or https URL")
        )
        .min(1)
        .max(10),
    variant: z.array(text(100).min(1)).max(20).default([]),
});

export function productRoutes({ adminApiKey }) {
    const router = Router();

    const requireAdmin = (req, res, next) => {
        // With no key configured nothing can match, so the route stays closed.
        if (!secretsMatch(req.get("x-api-key"), adminApiKey)) {
            throw new HttpError(401, "A valid API key is required");
        }
        next();
    };

    router.get("/products", async (req, res) => {
        res.json(await Product.find().select("-__v").lean());
    });

    router.get("/products/:id", async (req, res) => {
        const id = parse(objectId, req.params.id);
        const product = await Product.findById(id).select("-__v").lean();

        if (!product) throw new HttpError(404, "Product not found");
        res.json(product);
    });

    router.post("/create-products", requireAdmin, async (req, res) => {
        const product = await Product.create(parse(newProductSchema, req.body));
        res.status(201).json({ id: product.id });
    });

    return router;
}
