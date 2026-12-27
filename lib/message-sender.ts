/**
 * Provider-neutral sending seam (docs/architecture.md). The campaign executor and runner
 * depend only on this module; each Messaging Provider is an adapter behind it.
 */

import type { MessageImage } from "@/lib/message-image";
import type { WarmUpSchedule } from "@/lib/daily-limit";
import type { Pacing } from "@/lib/pacing";

/** How the provider reaches WhatsApp: a linked phone (WhatsApp Web) or Meta's official API. */
export type ConnectionType = "whatsapp_web" | "official_api";

export type ApprovalMode = "simulated" | "external";

export type MessageSenderCapabilities = {
  /** Drives the risk warnings staff see: a `whatsapp_web` number can get blocked. */
  readonly connectionType: ConnectionType;
  readonly pacing: Pacing;
  /** Whether the provider can show "digitando…" to the Recipient before a send (`showTyping`). */
  readonly typingIndicator: boolean;
  /** Sends per day the provider allows, counting every send; null when it imposes none. */
  readonly dailyMaximum: number | null;
  /** How the daily maximum starts low for a new number; null when the provider has no Warm-up. */
  readonly warmUp: WarmUpSchedule | null;
  readonly supportsQuickReplyButtons: boolean;
  /** `simulated`: the app approves Templates itself. `external`: the provider does. */
  readonly approvalMode: ApprovalMode;
};

declare const verifiedConnectionBrand: unique symbol;

/**
 * Opaque handle returned by `assertConnection` for a connection already
 * verified for the current message send. Callers pass it back into
 * `showTyping` and `send` on the same `MessageSender` without inspecting it.
 */
export type VerifiedConnection = {
  readonly [verifiedConnectionBrand]: true;
};

/** Creates a fresh opaque handle for `MessageSender.assertConnection` implementations. */
export function createVerifiedConnection(): VerifiedConnection {
  return {} as VerifiedConnection;
}

export type SendRequest = {
  readonly senderNumber: { id: string | null; phone: string | null };
  /** Verified connection handle returned by `assertConnection` for this send. */
  readonly connection?: VerifiedConnection;
  /** The Recipient's phone, digits only with country code (e.g. 5511987654321). */
  readonly recipient: string;
  readonly text: string;
  /**
   * The Template this notice renders, with each Campo's value for this
   * Recipient. A provider that sends approved Templates (Meta) sends these;
   * one that sends text uses `text`. Absent for the opt-out confirmation.
   */
  readonly template?: SendTemplate;
  /**
   * The Template's image, when it has one: the Recipient gets the image with
   * `text` as its caption. Absent for a plain text message, and for the
   * opt-out confirmation.
   */
  readonly image?: MessageImage;
  /**
   * Whether the Recipient gets a way to stop receiving notices: the opt-out
   * button when the provider renders one, otherwise the stop-word line.
   * False for the opt-out confirmation itself.
   */
  readonly optOut: boolean;
  /**
   * The provider message ID persisted by an earlier attempt, when there was
   * one. The send must reuse it so a retry can never deliver twice.
   */
  readonly providerMessageId: string | null;
  /**
   * Called once, right before the provider is asked to send, so a crash
   * mid-send leaves the attempt on record. Adapters that choose the message ID
   * themselves pass it, which makes a retry safe to repeat; an image send
   * follows the same rule as the text send of its provider. Adapters whose
   * provider assigns the ID pass null: such a send is at most once, because a
   * retry cannot tell whether the first attempt went out. Not invoked when
   * `providerMessageId` is set.
   */
  readonly recordSendAttempt: (providerMessageId: string | null) => Promise<void>;
};

export type SendTemplate = {
  /** The Template's name in the app (Modelo de mensagem). */
  readonly name: string;
  /** Campo name to this Recipient's value. */
  readonly values: Readonly<Record<string, string>>;
};

export interface MessageSender {
  readonly capabilities: MessageSenderCapabilities;
  /**
   * Confirms the provider has a Connection to send through (the Sender
   * Number) and returns an opaque handle callers can pass to `showTyping` and
   * `send`. Rejects with MessageSenderConnectionError when it does not.
   */
  assertConnection(expected?: SendRequest["senderNumber"]): Promise<VerifiedConnection>;
  /** Sends one message to one Recipient and returns the provider message ID. */
  send(request: SendRequest): Promise<string>;
  /**
   * Shows "digitando…" to the Recipient for `seconds`, resolving once that
   * time has passed. Only adapters declaring `typingIndicator` implement it.
   */
  showTyping?(request: TypingRequest): Promise<void>;
  /**
   * Which of these normalized phones have no WhatsApp, asked through the
   * paired Número de envio, so Confira can list them before the Envio is
   * saved. Only adapters that can check implement it.
   */
  findWithoutWhatsApp?(phones: readonly string[]): Promise<ReadonlySet<string>>;
}

export type TypingRequest = {
  readonly senderNumber: SendRequest["senderNumber"];
  /** Verified connection handle returned by `assertConnection` for this send. */
  readonly connection?: VerifiedConnection;
  readonly recipient: string;
  readonly seconds: number;
};

/**
 * There is no Connection to send through. `reason` says what the Operator can
 * do: "disconnected" (the number dropped, or the provider is out of reach)
 * clears once the number is paired again; "changed" (another number is paired
 * now) never does for an Envio bound to the old one.
 */
export class MessageSenderConnectionError extends Error {
  constructor(
    message: string,
    readonly reason: "disconnected" | "changed" = "disconnected",
  ) {
    super(message);
    this.name = "MessageSenderConnectionError";
  }
}

/**
 * The provider answered the send with a refusal, so the Message never reached
 * the Recipient, even though the attempt was recorded. The executor records
 * the reason instead of "Envio não confirmado"; `retryable` says whether
 * sending again may succeed.
 */
export class MessageNotSentError extends Error {
  constructor(
    message: string,
    readonly retryable: boolean,
  ) {
    super(message);
    this.name = "MessageNotSentError";
  }
}

export const RECIPIENT_WITHOUT_WHATSAPP = "Este número não tem WhatsApp";

/**
 * The Recipient can't receive WhatsApp messages at all, so no retry, by the
 * runner or by Tentar novamente, will ever reach them.
 */
export class RecipientUnreachableError extends MessageNotSentError {
  constructor(message: string = RECIPIENT_WITHOUT_WHATSAPP) {
    super(message, false);
    this.name = "RecipientUnreachableError";
  }
}

/** How long "digitando…" shows: 2 s for a short text, rising to 6 s at 400 characters or more. */
export function typingSeconds(text: string): number {
  return Math.round(2 + 4 * Math.min(1, text.length / 400));
}
