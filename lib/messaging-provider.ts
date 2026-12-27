import {
  createEvolutionMessageSender,
  type EvolutionMessageSenderDependencies,
} from "@/lib/evolution-message-sender";
import { getEvolutionAPI } from "@/lib/evolution-api";
import type { MessageSender } from "@/lib/message-sender";
import { getMetaCloudAPI } from "@/lib/meta-cloud-api";
import {
  createMetaMessageSender,
  type MetaMessageSenderDependencies,
} from "@/lib/meta-message-sender";
import { getPrisma } from "@/lib/prisma";

const MESSAGING_PROVIDERS = ["evolution", "meta"] as const;

export type MessagingProvider = (typeof MESSAGING_PROVIDERS)[number];

/** One provider per installation: `MESSAGING_PROVIDER`, default `evolution`. */
export function resolveMessagingProvider(value: string | undefined): MessagingProvider {
  if (!value) return "evolution";
  const provider = MESSAGING_PROVIDERS.find((known) => known === value);
  if (!provider) {
    throw new Error(
      `Unknown MESSAGING_PROVIDER "${value}". Valid providers: ${MESSAGING_PROVIDERS.join(", ")}.`,
    );
  }
  return provider;
}

export type MessagingProviderDependencies = EvolutionMessageSenderDependencies & MetaMessageSenderDependencies;

export function createMessageSender(
  env: Readonly<Record<string, string | undefined>>,
  dependencies: MessagingProviderDependencies,
): MessageSender {
  switch (resolveMessagingProvider(env.MESSAGING_PROVIDER)) {
    case "evolution":
      return createEvolutionMessageSender(dependencies);
    case "meta":
      return createMetaMessageSender(dependencies);
  }
}

let messageSender: MessageSender | null = null;

/**
 * The installation's sender. The worker resolves it at startup, so a bad
 * `MESSAGING_PROVIDER` stops the process before it claims any Message.
 */
export function getMessageSender(): MessageSender {
  messageSender ??= createMessageSender(process.env, {
    get database() {
      return getPrisma();
    },
    evolution: getEvolutionAPI,
    meta: getMetaCloudAPI,
  });
  return messageSender;
}
