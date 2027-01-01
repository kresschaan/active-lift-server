# Active Lift Server

REST API for [Active Lift](https://github.com/kresschaan/active-lift-website-project), a demo supplement store. It serves the product catalogue, prices carts, creates Stripe payments and records orders in MongoDB.

Built with Node 24, Express 5, Mongoose 9, Stripe and Zod.

## How checkout works

```mermaid
sequenceDiagram
    participant Web as Storefront
    participant API
    participant DB as MongoDB
    participant Stripe
    Web->>API: POST /create-payment-intent (product ids, quantities, shipping option)
    API->>DB: Read current prices
    API->>Stripe: Create PaymentIntent for the computed total
    API-->>Web: clientSecret and totals
    Web->>API: POST /create-orders (cart, address, paymentIntentId)
    API->>Stripe: Check that the payment amount matches the cart
    API->>DB: Save order as pending
    API-->>Web: Order id and access token
    Web->>Stripe: Confirm payment
    Stripe->>API: POST /stripe-webhook (signed)
    API->>DB: Mark order paid
```

## Design decisions

- **The server sets every price.** Clients send product ids, varieties and quantities. Prices, shipping and totals come from the database and `src/pricing.js`. Prices are converted to integer cents before any arithmetic.
- **Only Stripe can mark an order paid.** The webhook signature is verified, the paid amount must equal the order total, and a repeated event changes nothing.
- **Orders need a token, not just an id.** There are no user accounts, so creating an order returns a random access token once. Only its SHA-256 hash is stored. A missing order and a wrong token give the same 404.
- **The app is built by a function.** `createApp()` in `src/app.js` receives the Stripe client and settings. `index.js` loads the configuration, connects to MongoDB and listens. Tests pass in a fake Stripe client.
- **Missing secrets close features.** Without `ADMIN_API_KEY` nobody can create products. Without `STRIPE_WEBHOOK_SECRET` the webhook answers 503 and orders stay `pending`.

## Setup

You need Node 24 and a local MongoDB.

```sh
npm ci
cp .env.example .env   # then add a Stripe test mode secret key
npm run seed           # adds demo products
npm run dev            # http://localhost:3010
```

`npm run seed` adds or updates demo products by name and never deletes anything. It refuses to run against a database that is not on your machine unless you pass `-- --force`. Product names, copy and prices in the seed data are made up. The images are files in the storefront repository.

To receive webhooks locally, run `stripe listen --forward-to localhost:3010/stripe-webhook` and put the secret it prints in `STRIPE_WEBHOOK_SECRET`.

### Environment

| Variable                | Required | Default                                         | Purpose                                                |
| ----------------------- | -------- | ----------------------------------------------- | ------------------------------------------------------ |
| `DB_CONN`               | yes      |                                                 | MongoDB connection string                              |
| `STRIPE_SECRET_KEY`     | yes      |                                                 | Stripe secret key                                      |
| `STRIPE_WEBHOOK_SECRET` | no       |                                                 | Signing secret of the webhook endpoint                 |
| `ADMIN_API_KEY`         | no       |                                                 | Key for `POST /create-products`, 32 characters or more |
| `CORS_ORIGINS`          | no       | The live storefront and `http://localhost:5173` | Comma separated list of allowed origins                |
| `TRUST_PROXY_HOPS`      | no       | `0`                                             | Number of proxies in front of the app                  |
| `PORT`                  | no       | `3010`                                          | Port to listen on                                      |

`STRIPE_PUBLISHABLE_KEY`, used by earlier versions of this server, is no longer read.

### Scripts

| Command                | What it does                                  |
| ---------------------- | --------------------------------------------- |
| `npm run dev`          | Start and restart on changes                  |
| `npm start`            | Start                                         |
| `npm run seed`         | Add demo products                             |
| `npm test`             | Run the tests                                 |
| `npm run lint`         | Run ESLint                                    |
| `npm run format:check` | Check formatting. `npm run format` applies it |

The tests run the real app and a real in-memory MongoDB, with a fake Stripe client. The first run downloads a MongoDB binary.

## API

Errors look like `{ "error": "message" }`. Validation errors (400) add `details`, a list of `{ field, message }`.

| Method and path               | Purpose                                                    |
| ----------------------------- | ---------------------------------------------------------- |
| `GET /health`                 | 200 when the database is connected, otherwise 503          |
| `GET /products`               | All products                                               |
| `GET /products/:id`           | One product                                                |
| `POST /create-products`       | Add a product. Needs the `X-API-Key` header                |
| `POST /create-payment-intent` | Price a cart and start a payment                           |
| `POST /create-orders`         | Save an order for a payment. Returns `{ id, accessToken }` |
| `GET /orders/:id`             | Read an order. Needs `Authorization: Bearer <accessToken>` |
| `POST /stripe-webhook`        | Receives `payment_intent.succeeded` from Stripe            |

`POST /create-payment-intent` body:

```json
{
    "items": [
        {
            "productId": "65f0c0ffee0ddba11c0ffee0",
            "variant": "Vanilla",
            "quantity": 2
        }
    ],
    "shippingOption": "Delivery"
}
```

`variant` is left out for products without varieties. `quantity` is 1 to 99. `shippingOption` is `Delivery` ($30.00) or `Pick Up` (free). The response is:

```json
{
    "clientSecret": "pi_..._secret_...",
    "totals": {
        "subtotalCents": 3998,
        "shippingCents": 3000,
        "taxCents": 0,
        "totalCents": 6998
    }
}
```

`POST /create-orders` takes the same cart plus `paymentIntentId`, `firstName`, `lastName`, `email`, `phone`, `streetAdd1`, `streetAdd2` (optional), `city`, `state` and `zip`.

The two checkout endpoints share a limit of 20 requests per client every 15 minutes.

## Deploying

This version changes the checkout contract, so it must be released together with the matching storefront. Deploy the server first and the storefront directly after it. In the time between, browsing and the cart keep working, and checkout fails without charging anyone.

1. Set `STRIPE_WEBHOOK_SECRET` after adding a Stripe webhook endpoint for `https://<your host>/stripe-webhook` with the event `payment_intent.succeeded`.
2. Set `TRUST_PROXY_HOPS` to the number of proxies your host puts in front of the app. With the default behind a proxy, all visitors share one rate limit.
3. Use `/health` as the health check path.

On start, Mongoose adds a unique index on `orders.paymentIntentId`. It is sparse, so orders saved by earlier versions are unaffected. Those orders have no access token and can no longer be read through the API.

## Known limitations

- Stock, tax and refunds are not handled. Tax is always 0.
- No confirmation email is sent.
- Rate limits are kept in memory, so they reset on restart and are not shared between instances.
- Someone who bypasses the storefront can confirm a payment without creating an order. The webhook logs it for manual follow-up.

## License

ISC, as declared in `package.json`.
