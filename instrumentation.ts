/**
 * Runs once when the Next.js server boots. A bad MESSAGING_PROVIDER or ASSISTANT_PROVIDER stops the
 * server here rather than surfacing as a 500 on the first campaign start.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  // The demo sends nothing and calls no provider, so there is nothing to check.
  if (process.env.NEXT_PUBLIC_DEMO === "1") return;
  const { resolveMessagingProvider } = await import("@/lib/messaging-provider");
  resolveMessagingProvider(process.env.MESSAGING_PROVIDER);
  // The same for a half-done Assistente configuration.
  const { getAssistantModel } = await import("@/lib/assistant-provider");
  getAssistantModel();
  const { getMessageSender } = await import("@/lib/messaging-provider");
  const { dailyCapWarning } = await import("@/lib/daily-limit");
  const warning = dailyCapWarning(process.env, getMessageSender().capabilities.dailyMaximum);
  if (warning) console.warn(warning);
}
