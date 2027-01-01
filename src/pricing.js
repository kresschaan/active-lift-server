import { z } from "zod";
import { HttpError, objectId } from "./errors.js";
import { Product } from "./models.js";

export const SHIPPING_CENTS = { Delivery: 3000, "Pick Up": 0 };
const TAX_CENTS = 0;

export const cartSchema = z.object({
    items: z
        .array(
            z.object({
                productId: objectId,
                variant: z.string().max(100).default(""),
                quantity: z.number().int().min(1).max(99),
            })
        )
        .min(1)
        .max(50),
    shippingOption: z.enum(Object.keys(SHIPPING_CENTS)),
});

/**
 * Prices a cart from the database. Anything the client says about price is
 * ignored: cartSchema does not even accept it.
 */
export async function priceCart({ items, shippingOption }) {
    const ids = [...new Set(items.map((item) => item.productId))];
    const products = await Product.find({ _id: { $in: ids } })
        .select("name price variant")
        .lean();
    const productsById = new Map(
        products.map((product) => [product._id.toString(), product])
    );

    const lines = items.map((item) => {
        const product = productsById.get(item.productId.toLowerCase());

        if (!product) {
            throw new HttpError(
                409,
                "An item in your cart is no longer available"
            );
        }

        const variants = product.variant ?? [];
        const variantExists = variants.length
            ? variants.includes(item.variant)
            : item.variant === "";

        if (!variantExists) {
            throw new HttpError(
                409,
                `The selected variety of ${product.name} is not available`
            );
        }

        return {
            productId: product._id,
            name: product.name,
            variant: item.variant,
            quantity: item.quantity,
            unitPriceCents: Math.round(product.price * 100),
        };
    });

    const subtotalCents = lines.reduce(
        (sum, line) => sum + line.unitPriceCents * line.quantity,
        0
    );
    const shippingCents = SHIPPING_CENTS[shippingOption];

    return {
        lines,
        totals: {
            subtotalCents,
            shippingCents,
            taxCents: TAX_CENTS,
            totalCents: subtotalCents + shippingCents + TAX_CENTS,
        },
    };
}
