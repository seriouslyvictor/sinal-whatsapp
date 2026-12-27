import { describe, expect, it } from "vitest";

import { resolveAssistantModel } from "@/lib/assistant-provider";

describe("resolveAssistantModel", () => {
  it("is not configured without the provider key, or with a blank one", () => {
    expect(resolveAssistantModel({})).toBeNull();
    expect(resolveAssistantModel({ GOOGLE_GENERATIVE_AI_API_KEY: "  " })).toBeNull();
  });

  it("uses Gemini's stateless generateContent model, pinned to a fixed id", () => {
    const model = resolveAssistantModel({ GOOGLE_GENERATIVE_AI_API_KEY: "test-key" });
    expect(typeof model === "object" && model).toMatchObject({
      // Not "google.generative-ai.interactions": the Interactions API stores conversations.
      provider: "google.generative-ai",
      modelId: "gemini-4-hydrogen",
    });
  });

  it("sends the provider's requests through an injected fetch, so a test can record or replay them", async () => {
    const urls: string[] = [];
    const model = resolveAssistantModel(
      { GOOGLE_GENERATIVE_AI_API_KEY: "test-key" },
      {
        fetch: async (input) => {
          urls.push(String(input));
          throw new Error("offline");
        },
      },
    );
    if (!model || typeof model !== "object") throw new Error("expected a model");

    await expect(model.doGenerate({ prompt: [{ role: "user", content: [{ type: "text", text: "oi" }] }] })).rejects.toThrow();
    expect(urls).toEqual([expect.stringContaining("models/gemini-4-hydrogen:generateContent")]);
  });

  it("is off for a provider with no key, and names what a half-done configuration is missing", () => {
    expect(resolveAssistantModel({ ASSISTANT_PROVIDER: "openai" })).toBeNull();
    expect(resolveAssistantModel({ ASSISTANT_PROVIDER: "anthropic" })).toBeNull();
    expect(() => resolveAssistantModel({ ASSISTANT_PROVIDER: "openai", OPENAI_API_KEY: "k" })).toThrow(/ASSISTANT_MODEL/);
    expect(() => resolveAssistantModel({ ASSISTANT_PROVIDER: "openai-compatible" })).toThrow(/ASSISTANT_BASE_URL/);
    expect(() => resolveAssistantModel({ ASSISTANT_PROVIDER: "gemini" })).toThrow(/Unknown ASSISTANT_PROVIDER/);
  });

  it.each([
    [{ ASSISTANT_PROVIDER: "openai", OPENAI_API_KEY: "k" }, "https://api.openai.com/v1/responses"],
    [{ ASSISTANT_PROVIDER: "anthropic", ANTHROPIC_API_KEY: "k" }, "https://api.anthropic.com/v1/messages"],
    [{ ASSISTANT_PROVIDER: "openai-compatible", ASSISTANT_BASE_URL: "http://llm.test/v1" }, "http://llm.test/v1/chat/completions"],
  ])("calls the configured provider and model: %o", async (env, url) => {
    const requests: { url: string; body: Record<string, unknown> }[] = [];
    const model = resolveAssistantModel(
      { ...env, ASSISTANT_MODEL: "some-model" },
      {
        fetch: async (input, init) => {
          requests.push({ url: String(input), body: JSON.parse(String(init?.body)) });
          throw new Error("offline");
        },
      },
    );
    if (!model || typeof model !== "object") throw new Error("expected a model");

    await expect(model.doGenerate({ prompt: [{ role: "user", content: [{ type: "text", text: "oi" }] }] })).rejects.toThrow();
    expect(requests).toHaveLength(1);
    expect(requests[0].url).toBe(url);
    expect(requests[0].body.model).toBe("some-model");
    // OpenAI keeps answers for 30 days unless each request says not to.
    if (env.ASSISTANT_PROVIDER === "openai") expect(requests[0].body.store).toBe(false);
  });
});
