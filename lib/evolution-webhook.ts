import type { ConnectionState, IncomingEvent } from "@/lib/incoming-events";
import { asRecord, nonEmptyString } from "@/lib/json-guards";
import { isStopWord, OPT_OUT_BUTTON } from "@/lib/opt-out";
import { phoneFromWhatsAppId } from "@/lib/phone-validator";

function phoneNumberJid(value: unknown): string | undefined {
  const jid = nonEmptyString(value);
  if (!jid?.endsWith("@s.whatsapp.net")) return undefined;

  const user = jid.split("@", 1)[0].split(":", 1)[0];
  return user ? `${user}@s.whatsapp.net` : undefined;
}

export function canonicalEvolutionChatJid(value: unknown): string | undefined {
  const info = asRecord(value);
  if (!info) return undefined;

  const chatJid = nonEmptyString(info.Chat);
  if (!chatJid || !chatJid.endsWith("@lid")) return chatJid;

  const alternateJid = info.IsFromMe === true ? info.RecipientAlt : info.SenderAlt;
  return phoneNumberJid(alternateJid) ?? chatJid;
}

/** Whether a tap reached us, and on which button: the id we set when sending. */
function tappedButtonId(message: Record<string, unknown>): string | undefined {
  const nativeFlow = asRecord(asRecord(message.interactiveResponseMessage)?.nativeFlowResponseMessage);
  if (nativeFlow) {
    try {
      return nonEmptyString(asRecord(JSON.parse(String(nativeFlow.paramsJSON)))?.id);
    } catch {
      return undefined;
    }
  }
  return (
    nonEmptyString(asRecord(message.buttonsResponseMessage)?.selectedButtonID) ??
    nonEmptyString(asRecord(message.templateButtonReplyMessage)?.selectedID)
  );
}

function replyText(message: Record<string, unknown>): string | undefined {
  return nonEmptyString(message.conversation) ?? nonEmptyString(asRecord(message.extendedTextMessage)?.text);
}

function normalizeInbound(
  data: Record<string, unknown>,
  info: Record<string, unknown>,
  providerAccountId: string,
): IncomingEvent | null {
  const message = asRecord(data.Message);
  const chatJid = canonicalEvolutionChatJid(info);
  if (!message || info.IsGroup === true || !chatJid?.endsWith("@s.whatsapp.net")) return null;

  const source =
    tappedButtonId(message) === OPT_OUT_BUTTON.id
      ? "OPT_OUT_BUTTON"
      : isStopWord(replyText(message) ?? "")
        ? "OPT_OUT_KEYWORD"
        : null;
  const phone = phoneFromWhatsAppId(chatJid.split("@", 1)[0]);
  if (!source || !phone) return null;

  return { kind: "opt-out", providerAccountId, phone, source, timestamp: nonEmptyString(info.Timestamp) };
}

function normalizeMessage(
  root: Record<string, unknown>,
  providerAccountId: string,
): IncomingEvent | null {
  const data = asRecord(root.data);
  const info = asRecord(data?.Info);
  if (!data || !info) return null;
  if (info.IsFromMe !== true) return normalizeInbound(data, info, providerAccountId);

  const messageId = nonEmptyString(info.ID);
  if (!messageId) return null;
  return {
    kind: "message-status",
    providerAccountId,
    messageIds: [messageId],
    status: "SENT",
    timestamp: nonEmptyString(info.Timestamp),
  };
}

function normalizeReceipt(
  root: Record<string, unknown>,
  providerAccountId: string,
): IncomingEvent | null {
  const data = asRecord(root.data);
  if (!data) return null;

  // Evolution Go forwards only these receipts; it never reports a failed delivery.
  const state = nonEmptyString(root.state);
  const status =
    state === "Delivered"
      ? "DELIVERED"
      : state === "Read" || state === "ReadSelf"
        ? "READ"
        : null;
  if (!status) return null;

  const rawMessageIds = data.MessageIDs;
  if (!Array.isArray(rawMessageIds)) return null;

  const messageIds = rawMessageIds.filter(
    (messageId): messageId is string =>
      typeof messageId === "string" && messageId.length > 0,
  );
  if (messageIds.length === 0) return null;

  return {
    kind: "message-status",
    providerAccountId,
    messageIds,
    status,
    timestamp: nonEmptyString(data.Timestamp),
  };
}

const CONNECTION_STATES: Record<string, ConnectionState> = {
  Connected: "connected",
  Disconnected: "disconnected",
  LoggedOut: "logged-out",
  TemporaryBan: "temporary-ban",
  ConnectFailure: "connect-failure",
};

function wholeNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isInteger(value) ? value : undefined;
}

/**
 * whatsmeow's connection events as Evolution Go forwards them (pinned source
 * 9337afc, pkg/whatsmeow/service/whatsmeow.go). LoggedOut and ConnectFailure
 * carry WhatsApp's code in Reason; TemporaryBan carries its ban reason in Code
 * and its length in Expire, a Go duration in nanoseconds. Evolution Go adds the
 * code's text as a lowercase `reason`. instanceToken, also on the payload, is
 * never kept.
 */
function normalizeConnection(
  root: Record<string, unknown>,
  providerAccountId: string,
  state: ConnectionState,
): IncomingEvent {
  const data = asRecord(root.data) ?? {};
  const code = wholeNumber(state === "temporary-ban" ? data.Code : data.Reason);
  const reason = nonEmptyString(data.reason) ?? nonEmptyString(data.Message);
  const expireNs = state === "temporary-ban" ? wholeNumber(data.Expire) : undefined;
  const banSeconds = expireNs ? Math.round(expireNs / 1_000_000_000) : undefined;
  return {
    kind: "connection",
    providerAccountId,
    state,
    ...(code !== undefined && { code }),
    ...(reason && { reason }),
    ...(banSeconds && { banSeconds }),
  };
}

/**
 * Evolution Go's webhook as provider-neutral events. A button tap is read from
 * the Message event, not ButtonClick: ButtonClick's phone and chat arrive null
 *.
 */
export function normalizeEvolutionWebhook(payload: unknown): IncomingEvent | null {
  const root = asRecord(payload);
  const providerAccountId = nonEmptyString(root?.instanceId);
  const event = nonEmptyString(root?.event);
  if (!root || !providerAccountId || !event) return null;

  if (event === "Message" || event === "SendMessage") {
    return normalizeMessage(root, providerAccountId);
  }
  if (event === "Receipt") return normalizeReceipt(root, providerAccountId);
  const connection = CONNECTION_STATES[event];
  if (connection) return normalizeConnection(root, providerAccountId, connection);
  return null;
}
