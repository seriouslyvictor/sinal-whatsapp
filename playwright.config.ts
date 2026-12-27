import { defineConfig, devices } from "@playwright/test";

/**
 * Browser e2e: full Operator workflows against the app running natively on the
 * local environment (own Postgres, Redis, Evolution Go with a paired number).
 * Opt-in: `pnpm run test:e2e` loads .env and the gitignored .env.live.
 * The Assistente gets the live-test Gemini key, so it is never the app's own.
 */
export default defineConfig({
  testDir: "./e2e",
  // The demo has its own configuration.
  testIgnore: "demo/**",
  timeout: 180_000,
  expect: { timeout: 15_000 },
  workers: 1,
  reporter: [["list"]],
  use: {
    baseURL: "http://localhost:3000",
    ...devices["Desktop Chrome"],
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  webServer: {
    command: "pnpm run dev",
    url: "http://localhost:3000/login",
    timeout: 180_000,
    // A server already on :3000 might lack the Assistente's key.
    reuseExistingServer: false,
    // .env.live is loaded after .env, so its test key wins over the app's own.
    env: { GOOGLE_GENERATIVE_AI_API_KEY: process.env.GOOGLE_GENERATIVE_AI_API_KEY ?? "" },
  },
});
