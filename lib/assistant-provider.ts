/**
 * The Assistant seam's provider choice, like MessageSender's
 * (docs/architecture.md): one provider per installation, by config.
 *
 *   ASSISTANT_PROVIDER  google (default) | openai | anthropic | openai-compatible
 *   ASSISTANT_MODEL     the model id; only google has a default
 *   ASSISTANT_BASE_URL  only for openai-compatible, e.g. http://localhost:11434/v1
 *
 * The key is the provider's usual variable. Without it the Assistente is not
 * configured and the rest of the app is unchanged. Server-side only: the key
 * never reaches the browser.
 */
import { createAnthropic } from "@ai-sdk/anthropic";
import { createGoogleGenerativeAI } from "@ai-sdk/google";
import { createOpenAI } from "@ai-sdk/openai";
import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import { defaultSettingsMiddleware, wrapLanguageModel, type LanguageModel } from "ai";

/** Pinned, never an alias that moves: a new model can answer differently, so change it only after an eval run. */
export const GEMINI_MODEL_ID = "gemini-4-hydrogen";

export const ASSISTANT_PROVIDERS = ["google", "openai", "anthropic", "openai-compatible"] as const;
export type AssistantProvider = (typeof ASSISTANT_PROVIDERS)[number];

export type AssistantModelOptions = {
  /**
   * The HTTP client the provider calls. Only tests pass one: the contract
   * suite records the real provider's responses through it, and the
   * faked-model tests replay them, so the provider's own adapter still runs.
   */
  fetch?: typeof globalThis.fetch;
};

type Env = Readonly<Record<string, string | undefined>>;

function readProvider(env: Env): AssistantProvider {
  const value = env.ASSISTANT_PROVIDER?.trim() || "google";
  const provider = ASSISTANT_PROVIDERS.find((known) => known === value);
  if (!provider) throw new Error(`Unknown ASSISTANT_PROVIDER "${value}". Use one of: ${ASSISTANT_PROVIDERS.join(", ")}.`);
  return provider;
}

function requireSetting(env: Env, name: string, provider: AssistantProvider): string {
  const value = env[name]?.trim();
  if (!value) throw new Error(`${name} is required with ASSISTANT_PROVIDER=${provider}.`);
  return value;
}

/** The installation's model, or null when the Assistente is not configured. Throws on a half-done configuration. */
export function resolveAssistantModel(env: Env, { fetch }: AssistantModelOptions = {}): LanguageModel | null {
  const provider = readProvider(env);
  switch (provider) {
    case "google": {
      const apiKey = env.GOOGLE_GENERATIVE_AI_API_KEY?.trim();
      if (!apiKey) return null;
      // google(...) is the generateContent endpoint, which keeps no conversation.
      // Never google.interactions(...): it stores conversation state by default.
      return createGoogleGenerativeAI({ apiKey, fetch })(env.ASSISTANT_MODEL?.trim() || GEMINI_MODEL_ID);
    }
    case "openai": {
      const apiKey = env.OPENAI_API_KEY?.trim();
      if (!apiKey) return null;
      // The Responses API stores each answer unless told not to.
      return wrapLanguageModel({
        model: createOpenAI({ apiKey, fetch })(requireSetting(env, "ASSISTANT_MODEL", provider)),
        middleware: defaultSettingsMiddleware({ settings: { providerOptions: { openai: { store: false } } } }),
      });
    }
    case "anthropic": {
      const apiKey = env.ANTHROPIC_API_KEY?.trim();
      if (!apiKey) return null;
      return createAnthropic({ apiKey, fetch })(requireSetting(env, "ASSISTANT_MODEL", provider));
    }
    case "openai-compatible":
      // A local server often needs no key, so choosing this provider is what turns the Assistente on.
      return createOpenAICompatible({
        name: "openai-compatible",
        baseURL: requireSetting(env, "ASSISTANT_BASE_URL", provider),
        apiKey: env.ASSISTANT_API_KEY?.trim() || undefined,
        includeUsage: true,
        fetch,
      })(requireSetting(env, "ASSISTANT_MODEL", provider));
  }
}

let assistantModel: LanguageModel | null | undefined;

export function getAssistantModel(): LanguageModel | null {
  if (assistantModel === undefined) assistantModel = resolveAssistantModel(process.env);
  return assistantModel;
}
