import { z } from "zod";

const DEFAULT_ORIGINS =
    "https://active-lift-website-project.vercel.app,http://localhost:5173";

// An empty value in a hosting dashboard should mean "not set".
const optionalSecret = (minLength) =>
    z.preprocess(
        (value) => (value === "" ? undefined : value),
        z.string().min(minLength).optional()
    );

const envSchema = z.object({
    DB_CONN: z.string().min(1),
    PORT: z.coerce.number().int().min(0).max(65535).default(3010),
    STRIPE_SECRET_KEY: z.string().min(1),
    STRIPE_WEBHOOK_SECRET: optionalSecret(1),
    ADMIN_API_KEY: optionalSecret(32),
    CORS_ORIGINS: z.string().default(DEFAULT_ORIGINS),
    TRUST_PROXY_HOPS: z.coerce.number().int().min(0).default(0),
});

export function loadConfig(env = process.env) {
    const result = envSchema.safeParse(env);

    if (!result.success) {
        // Names and reasons only. Values may be secrets.
        const problems = result.error.issues
            .map((issue) => `${issue.path.join(".")}: ${issue.message}`)
            .join("; ");
        throw new Error(`Invalid environment configuration. ${problems}`);
    }

    const values = result.data;

    return {
        dbUri: values.DB_CONN,
        port: values.PORT,
        stripeSecretKey: values.STRIPE_SECRET_KEY,
        stripeWebhookSecret: values.STRIPE_WEBHOOK_SECRET,
        adminApiKey: values.ADMIN_API_KEY,
        corsOrigins: values.CORS_ORIGINS.split(",")
            .map((origin) => origin.trim().replace(/\/$/, ""))
            .filter(Boolean),
        trustProxyHops: values.TRUST_PROXY_HOPS,
    };
}
