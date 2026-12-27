import {
  createVerifiedConnection,
  MessageNotSentError,
  MessageSenderConnectionError,
  type MessageSender,
  type MessageSenderCapabilities,
} from "@/lib/message-sender";
import { MetaGraphError, type MetaCloudAPI } from "@/lib/meta-cloud-api";
import { withOptOutLine } from "@/lib/opt-out";

/** Every Modelo is written in Portuguese. */
export const META_TEMPLATE_LANGUAGE = "pt_BR";

/**
 * Meta's official API (`official_api`): no ban risk to pace around, so a steady
 * 1 s gap, far below Meta's throughput. No "digitando…" and no Warm-up. Meta
 * approves Templates. The daily maximum is the limit of a portfolio that is not
 * verified yet.
 */
export const META_CAPABILITIES: MessageSenderCapabilities = {
  connectionType: "official_api",
  pacing: { minGapSeconds: 1, maxGapSeconds: 1 },
  typingIndicator: false,
  dailyMaximum: 250,
  warmUp: null,
  supportsQuickReplyButtons: true,
  approvalMode: "external",
};

/**
 * The name a Modelo has on Meta, which allows only lowercase letters, digits
 * and underscores: "Aviso de Reposição" becomes "aviso_de_reposicao". Until
 * the app stores the name Meta approved, the Template must exist under this name.
 */
export function metaTemplateName(name: string): string {
  return name
    // NFKD also unfolds compatibility forms such as "ª" and "º".
    .normalize("NFKD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
}

// Error codes from Meta's WhatsApp Cloud API error-code reference.
/** The token or the app's permissions are wrong: every send would fail the same way. */
const CONNECTION_CODES = new Set([3, 10, 190, 200, 131005]);
/** Temporary: throughput, pair-rate and service limits, and Meta's own "try again". */
const RETRYABLE_CODES = new Set([1, 2, 4, 80007, 130429, 131000, 131016, 131056]);

/** "(#132001) Template name does not exist in the translation" → "132001 Template name does not exist in the translation: <details>" */
function describe(error: MetaGraphError): string {
  const title = error.message.replace(/^\(#\d+\)\s*/, "");
  const prefix = error.code === null ? "Meta" : `Meta ${error.code}`;
  return `${prefix}: ${title}${error.details ? ` (${error.details})` : ""}`;
}

/** A Graph API answer means Meta took a decision, so the Message did not go out. */
function sendFailure(error: unknown): Error {
  if (!(error instanceof MetaGraphError)) return error instanceof Error ? error : new Error(String(error));
  if (error.code !== null && CONNECTION_CODES.has(error.code)) return new MessageSenderConnectionError(describe(error));
  const retryable = error.code === null ? error.httpStatus >= 500 : RETRYABLE_CODES.has(error.code);
  return new MessageNotSentError(describe(error), retryable);
}

export type MetaMessageSenderDependencies = {
  /** Resolved on every call so a missing Meta configuration fails the send, not startup. */
  readonly meta: () => MetaCloudAPI;
};

export function createMetaMessageSender({ meta }: MetaMessageSenderDependencies): MessageSender {
  return {
    capabilities: META_CAPABILITIES,

    async assertConnection(expected) {
      let number;
      try {
        number = await meta().phoneNumber();
      } catch (error) {
        if (error instanceof MetaGraphError) throw new MessageSenderConnectionError(describe(error));
        throw error;
      }
      if (number.status !== "CONNECTED") {
        throw new MessageSenderConnectionError(`O Número de envio não está conectado na Meta (situação: ${number.status ?? "desconhecida"}).`);
      }
      // An Envio stays with the number it was created for, even if the configured one changes.
      if (expected?.phone && expected.phone !== number.phone) {
        throw new MessageSenderConnectionError("O Número de envio mudou desde que este Envio foi criado.");
      }
      return createVerifiedConnection();
    },

    async send({ recipient, text, template, image, optOut, providerMessageId, recordSendAttempt }) {
      // Meta assigns the id, so a known one means this Message already went out.
      if (providerMessageId) return providerMessageId;
      if (image) throw new MessageNotSentError("Modelos com imagem ainda não podem ser enviados pela Meta.", false);
      const api = meta();
      // Meta assigns the id, so the send is at most once (docs/architecture.md). On a Template
      // the opt-out is part of what Meta approved; free text carries the line.
      await recordSendAttempt(null);
      try {
        return template
          ? await api.sendTemplate(recipient, {
              name: metaTemplateName(template.name),
              language: META_TEMPLATE_LANGUAGE,
              parameters: Object.entries(template.values).map(([name, value]) => ({ name, text: value })),
            })
          : await api.sendText(recipient, optOut ? withOptOutLine(text) : text);
      } catch (error) {
        throw sendFailure(error);
      }
    },
  };
}
