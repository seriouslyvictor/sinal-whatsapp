import path from "node:path";

import { defineConfig } from "vitest/config";

/**
 * The Assistente's provider contract suite: real calls to Gemini through
 * the real seam, tool loop and route. `pnpm run test:assistant:contract`;
 * `test:assistant:contract:record` (`--mode record`) also rewrites the
 * recorded responses the faked-model tests replay.
 * Needs GOOGLE_GENERATIVE_AI_API_KEY (the test key) and a test Postgres.
 */
export default defineConfig(({ mode }) => ({
  test: {
    environment: "node",
    include: ["**/*.contract.test.ts"],
    exclude: ["node_modules/**", ".claude/**"],
    // Each case is a real, billed call: run them one at a time.
    fileParallelism: false,
    testTimeout: 120_000,
    hookTimeout: 30_000,
    env: { RECORD_ASSISTANT_FIXTURES: mode === "record" ? "1" : "" },
    // next-auth imports "next/server" without an extension, which Node's ESM
    // loader refuses; inlined, Vite resolves it as Next.js does.
    server: { deps: { inline: ["next-auth"] } },
  },
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./"),
    },
  },
}));
