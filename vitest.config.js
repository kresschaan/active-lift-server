import { defineConfig } from "vitest/config";

export default defineConfig({
    test: {
        maxWorkers: 2,
        // The first run may download a MongoDB binary.
        hookTimeout: 120_000,
    },
});
