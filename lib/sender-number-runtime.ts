import { getEvolutionAPI } from "@/lib/evolution-api";
import { createEvolutionConnectionAdapter } from "@/lib/evolution-connection-adapter";
import { getMetaCloudAPI } from "@/lib/meta-cloud-api";
import { createMetaConnectionAdapter } from "@/lib/meta-connection-adapter";
import { resolveMessagingProvider } from "@/lib/messaging-provider";
import { offerProfilePicture } from "@/lib/profile-picture-handoff";
import { getPrisma } from "@/lib/prisma";
import { createSenderNumbers, type SenderNumbers } from "@/lib/sender-numbers";

const WEBHOOK_PATH = "/api/webhooks/evolution";

// The webhook goes to the app's own public URL (AUTH_URL) unless
// EVOLUTION_WEBHOOK_URL overrides it, e.g. local dev reached via host.docker.internal.
export function evolutionWebhookOptions(env: Record<string, string | undefined> = process.env) {
  const secret = env.EVOLUTION_WEBHOOK_SECRET;
  const baseUrl = env.EVOLUTION_WEBHOOK_URL || (env.AUTH_URL && new URL(WEBHOOK_PATH, env.AUTH_URL).toString());
  if (!baseUrl || !secret) throw new Error("Webhook configuration missing");
  const url = new URL(baseUrl);
  url.searchParams.set("secret", secret);
  return { webhookUrl: url.toString(), subscribe: ["MESSAGE", "SEND_MESSAGE", "CONNECTION", "QRCODE", "READ_RECEIPT"] };
}

let numbers: SenderNumbers | undefined;
export function getSenderNumbers(): SenderNumbers {
  switch (resolveMessagingProvider(process.env.MESSAGING_PROVIDER)) {
    case "evolution":
      return numbers ??= createSenderNumbers({ database: getPrisma(), adapter: createEvolutionConnectionAdapter(getEvolutionAPI, () => evolutionWebhookOptions(), image => offerProfilePicture(image, evolutionWebhookOptions().webhookUrl)) });
    case "meta":
      return numbers ??= createSenderNumbers({ database: getPrisma(), adapter: createMetaConnectionAdapter(getMetaCloudAPI) });
  }
}
