import { z } from "zod";

/** An error whose message is safe to send to the client. */
export class HttpError extends Error {
    constructor(status, message, details) {
        super(message);
        this.status = status;
        this.details = details;
    }
}

/** Parses input with a zod schema, or throws a 400 listing the bad fields. */
export function parse(schema, input) {
    const result = schema.safeParse(input ?? {});

    if (!result.success) {
        throw new HttpError(
            400,
            "Invalid request",
            result.error.issues.map((issue) => ({
                field: issue.path.join("."),
                message: issue.message,
            }))
        );
    }

    return result.data;
}

export const objectId = z
    .string()
    .regex(/^[a-f\d]{24}$/i, "Must be a valid id");

export function notFound() {
    throw new HttpError(404, "Not found");
}

export function errorHandler(logger) {
    // Express identifies error handlers by their four parameters.
    return (error, req, res, _next) => {
        // body-parser and express errors carry a 4xx status of their own.
        const status =
            error.status >= 400 && error.status < 500 ? error.status : 500;

        if (error instanceof HttpError) {
            return res
                .status(error.status)
                .json({ error: error.message, details: error.details });
        }

        if (status === 500) {
            // Never log the request body: it can contain customer details.
            logger.error(
                `${req.method} ${req.path} failed: ${error.stack ?? error}`
            );
            return res.status(500).json({ error: "Internal server error" });
        }

        return res.status(status).json({
            error:
                status === 413
                    ? "Request body is too large"
                    : "Malformed request",
        });
    };
}
