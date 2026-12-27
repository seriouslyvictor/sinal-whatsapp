import type { PrismaClient } from "@prisma/client";

import { EvolutionAPIError, type EvolutionAPI, type EvolutionConnection } from "@/lib/evolution-api";
import { EVOLUTION_CAPABILITIES } from "@/lib/evolution-capabilities";
import { evolutionCredentials } from "@/lib/evolution-connection-adapter";
import { createEvolutionConnectionAdapter } from "@/lib/evolution-connection-adapter";
import { createSenderNumbers } from "@/lib/sender-numbers";
import { SenderConnectionError } from "@/lib/sender-connection-adapter";
import {
  createVerifiedConnection,
  MessageSenderConnectionError,
  RecipientUnreachableError,
  type MessageSender,
  type VerifiedConnection,
} from "@/lib/message-sender";
import { OPT_OUT_BUTTON, OPT_OUT_FOOTER, withOptOutLine } from "@/lib/opt-out";

/**
 * With CHECK_USER_EXISTS on, Evolution Go refuses a number without WhatsApp
 * before sending: 500 `{"error":"number +55…@s.whatsapp.net is not registered on WhatsApp"}`
 * (captured from production on 2026-10-28).
 */
function sendFailure(error: unknown): unknown {
  if (error instanceof EvolutionAPIError && /is not registered on WhatsApp/.test(error.message)) {
    return new RecipientUnreachableError();
  }
  return error;
}

export type EvolutionMessageSenderDependencies = {
  readonly database: Pick<PrismaClient, "senderNumber" | "campaign" | "$transaction" | "warmUp">;
  /** Resolved on every call so a missing Evolution configuration fails the send, not startup. */
  readonly evolution: () => EvolutionAPI;
  /** Defaults to the declared capability; tests turn it off to reach the stop-word line. */
  readonly quickReplyButtons?: boolean;
};

type VerifiedEvolutionConnection = {
  readonly id: string;
  readonly phone: string;
  readonly credentials: EvolutionConnection;
};

export function createEvolutionMessageSender({
  database,
  evolution,
  quickReplyButtons = EVOLUTION_CAPABILITIES.supportsQuickReplyButtons,
}: EvolutionMessageSenderDependencies): MessageSender {
  const numbers = createSenderNumbers({ database, adapter: createEvolutionConnectionAdapter(evolution, () => ({})) });
  const verifiedConnections = new WeakMap<VerifiedConnection, VerifiedEvolutionConnection>();

  async function activeConnection(expected?: { id: string | null; phone: string | null }): Promise<VerifiedEvolutionConnection> {
    try {
      const number = await numbers.assertReadyNumber(expected);
      return { id: number.id, phone: number.phone, credentials: evolutionCredentials(number) };
    } catch (error) {
      if (error instanceof SenderConnectionError) throw new MessageSenderConnectionError(error.message, error.code === "number_mismatch" ? "changed" : "disconnected");
      throw error;
    }
  }

  function resolveVerifiedConnection(
    connection: VerifiedConnection | undefined,
    expected?: { id: string | null; phone: string | null },
  ): EvolutionConnection | null {
    if (!connection) return null;
    const verified = verifiedConnections.get(connection);
    if (!verified) return null;
    if (expected && (expected.id !== verified.id || expected.phone !== verified.phone)) return null;
    return verified.credentials;
  }

  return {
    capabilities: { ...EVOLUTION_CAPABILITIES, supportsQuickReplyButtons: quickReplyButtons },

    async assertConnection(expected) {
      const verified = await activeConnection(expected);
      const handle = createVerifiedConnection();
      verifiedConnections.set(handle, verified);
      return handle;
    },

    async showTyping({ senderNumber, connection, recipient, seconds }) {
      const reused = resolveVerifiedConnection(connection, senderNumber);
      const credentials = reused ?? (await activeConnection(senderNumber)).credentials;
      try {
        await evolution().showTyping(credentials, recipient, seconds);
      } catch (error) {
        if (reused && error instanceof EvolutionAPIError) {
          await activeConnection(senderNumber);
        }
        throw error;
      }
    },

    async findWithoutWhatsApp(phones) {
      return evolution().findWithoutWhatsApp((await activeConnection()).credentials, phones);
    },

    async send({ senderNumber, connection, recipient, text, image, optOut, providerMessageId, recordSendAttempt }) {
      const reused = resolveVerifiedConnection(connection, senderNumber);
      const credentials = reused ?? (await activeConnection(senderNumber)).credentials;
      const api = evolution();
      try {
        // A button message can't carry an image, so an image notice always uses the
        // stop-word line. /send/media takes our id like /send/text, so a retry is safe.
        if (optOut && quickReplyButtons && !image) {
          // /send/button can't take our id, so a known id means it already went out.
          if (providerMessageId) return providerMessageId;
          await recordSendAttempt(null);
          return await api.sendReplyButtons(credentials, recipient, { title: "Aviso", description: text, footer: OPT_OUT_FOOTER, buttons: [OPT_OUT_BUTTON] });
        }
        const body = optOut ? withOptOutLine(text) : text;
        if (image) {
          return providerMessageId
            ? await api.sendTrackedImageWithId(credentials, recipient, image, body, providerMessageId)
            : await api.sendTrackedImage(credentials, recipient, image, body, recordSendAttempt);
        }
        return providerMessageId
          ? await api.sendTrackedTextWithId(credentials, recipient, body, providerMessageId)
          : await api.sendTrackedText(credentials, recipient, body, recordSendAttempt);
      } catch (error) {
        const failure = sendFailure(error);
        if (reused && error instanceof EvolutionAPIError && !(failure instanceof RecipientUnreachableError)) {
          await activeConnection(senderNumber);
        }
        throw failure;
      }
    },
  };
}
