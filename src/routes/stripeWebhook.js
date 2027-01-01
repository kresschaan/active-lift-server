import { HttpError } from "../errors.js";
import { Order } from "../models.js";

/** Needs the raw request body: the signature covers the exact bytes sent. */
export function stripeWebhook({ stripe, webhookSecret, logger }) {
    return async (req, res) => {
        if (!webhookSecret) {
            throw new HttpError(503, "Webhook is not configured");
        }

        let event;

        try {
            event = stripe.webhooks.constructEvent(
                req.body,
                req.get("stripe-signature"),
                webhookSecret
            );
        } catch {
            throw new HttpError(400, "Invalid webhook signature");
        }

        if (event.type === "payment_intent.succeeded") {
            await markOrderPaid(event.data.object, logger);
        }

        res.json({ received: true });
    };
}

async function markOrderPaid(paymentIntent, logger) {
    // Stripe can deliver an event more than once. The status filter makes
    // repeats a no-op, and paidAt keeps the time of the first delivery.
    const { modifiedCount } = await Order.updateOne(
        {
            paymentIntentId: paymentIntent.id,
            totalCents: paymentIntent.amount_received,
            status: "pending",
        },
        { status: "paid", paidAt: new Date() }
    );

    if (modifiedCount === 0) {
        const alreadyPaid = await Order.exists({
            paymentIntentId: paymentIntent.id,
            status: "paid",
        });

        // Retrying will not fix a missing order or a wrong amount, so the event
        // is acknowledged and left in the log for a person to look at.
        if (!alreadyPaid) {
            logger.error(
                `Payment ${paymentIntent.id} succeeded without a matching order`
            );
        }
    }
}
