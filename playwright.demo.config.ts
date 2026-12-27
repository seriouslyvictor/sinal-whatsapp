import { defineConfig, devices } from "@playwright/test";

/**
 * Browser e2e of the demo (docs/demo.md). It needs no database, no Redis and no
 * keys, so it runs anywhere: `pnpm run test:e2e:demo`. PLAYWRIGHT_CHANNEL=chrome
 * uses the installed Chrome instead of the browser Playwright downloads.
 * DEMO_URL=https://example.com tests a published demo instead of building one.
 */
const PORT = 3457;
const publishedURL = process.env.DEMO_URL;
const env = { NEXT_PUBLIC_DEMO: "1", NEXT_PUBLIC_BASE_PATH: "/sinal", NEXT_TELEMETRY_DISABLED: "1" };

export default defineConfig({
  testDir: "./e2e/demo",
  timeout: 60_000,
  fullyParallel: true,
  expect: { timeout: 15_000 },
  reporter: [["list"]],
  use: { baseURL: publishedURL ?? `http://localhost:${PORT}`, ...devices["Desktop Chrome"], screenshot: "only-on-failure", channel: process.env.PLAYWRIGHT_CHANNEL },
  webServer: publishedURL ? undefined : {
    command: `pnpm exec next build && pnpm exec next start -p ${PORT}`,
    url: `http://localhost:${PORT}/sinal`,
    timeout: 180_000,
    reuseExistingServer: true,
    env,
  },
});
