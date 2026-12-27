import { describe, expect, it } from "vitest";

import { evolutionWebhookOptions } from "@/lib/sender-number-runtime";

describe("evolutionWebhookOptions", () => {
  it("points the webhook at the app's own public URL when no override is set", () => {
    const { webhookUrl } = evolutionWebhookOptions({
      AUTH_URL: "https://envios.example.org",
      EVOLUTION_WEBHOOK_SECRET: "s3cret",
    });

    expect(webhookUrl).toBe("https://envios.example.org/api/webhooks/evolution?secret=s3cret");
  });

  it("prefers an explicit EVOLUTION_WEBHOOK_URL, for an Evolution Go that can't reach the public URL", () => {
    const { webhookUrl } = evolutionWebhookOptions({
      AUTH_URL: "https://envios.example.org",
      EVOLUTION_WEBHOOK_URL: "http://host.docker.internal:3000/api/webhooks/evolution",
      EVOLUTION_WEBHOOK_SECRET: "s3cret",
    });

    expect(webhookUrl).toBe("http://host.docker.internal:3000/api/webhooks/evolution?secret=s3cret");
  });

  it("refuses to register a webhook without a secret or any URL", () => {
    expect(() => evolutionWebhookOptions({ AUTH_URL: "https://envios.example.org" })).toThrow(
      "Webhook configuration missing",
    );
    expect(() => evolutionWebhookOptions({ EVOLUTION_WEBHOOK_SECRET: "s3cret" })).toThrow(
      "Webhook configuration missing",
    );
  });
});
