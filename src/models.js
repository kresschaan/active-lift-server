import mongoose from "mongoose";

const { Schema } = mongoose;

const productSchema = new Schema({
    name: { type: String, required: true },
    desc_title: String,
    description: String,
    brand: String,
    category: String,
    // US dollars, matching the documents already stored. Converted to integer
    // cents before any arithmetic (see pricing.js).
    price: { type: Number, required: true, min: 0 },
    review: String,
    image: [String],
    variant: [String],
});

const orderSchema = new Schema(
    {
        firstName: { type: String, required: true },
        lastName: { type: String, required: true },
        email: { type: String, required: true },
        phone: { type: String, required: true },
        streetAdd1: { type: String, required: true },
        streetAdd2: String,
        city: { type: String, required: true },
        state: { type: String, required: true },
        zip: { type: String, required: true },
        shippingOption: { type: String, required: true },
        items: [
            {
                _id: false,
                productId: { type: Schema.Types.ObjectId, required: true },
                name: { type: String, required: true },
                variant: String,
                quantity: { type: Number, required: true },
                unitPriceCents: { type: Number, required: true },
            },
        ],
        subtotalCents: { type: Number, required: true },
        shippingCents: { type: Number, required: true },
        taxCents: { type: Number, required: true },
        totalCents: { type: Number, required: true },
        status: {
            type: String,
            enum: ["pending", "paid"],
            default: "pending",
            required: true,
        },
        paidAt: Date,
        // Sparse because orders created before this field existed do not have it.
        paymentIntentId: {
            type: String,
            required: true,
            unique: true,
            sparse: true,
        },
        accessTokenHash: { type: String, required: true, select: false },
    },
    { timestamps: true }
);

export const Product = mongoose.model("product", productSchema, "products");
export const Order = mongoose.model("order", orderSchema, "orders");
