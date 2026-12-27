import path from "node:path";

import { defineConfig } from "vitest/config";

/**
 * The Assistente's evals: each case runs several times through the real
 * tool loop against the real Gemini. `pnpm run test:assistant:evals`.
 * Needs GOOGLE_GENERATIVE_AI_API_KEY (the test key) and a test Postgres.
 *.
 */
export default defineConfig({
  test: {
    environment: "node",
    include: ["**/*.eval.test.ts"],
    exclude: ["node_modules/**", ".claude/**"],
    // Real, billed calls: one file at a time; a case's repetitions run side by side inside it.
    fileParallelism: false,
    testTimeout: 600_000,
    hookTimeout: 120_000,
  },
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./"),
    },
  },
});
