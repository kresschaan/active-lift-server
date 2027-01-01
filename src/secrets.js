import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

export const sha256 = (value) =>
    createHash("sha256").update(value).digest("hex");

export const createToken = () => randomBytes(32).toString("base64url");

/** Constant-time comparison. Hashing first makes both sides the same length. */
export function secretsMatch(provided, expected) {
    if (!provided || !expected) return false;

    return timingSafeEqual(
        Buffer.from(sha256(provided)),
        Buffer.from(sha256(expected))
    );
}
