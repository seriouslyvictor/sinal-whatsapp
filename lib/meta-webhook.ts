import type { IncomingEvent, IncomingMessageStatus } from "@/lib/incoming-events";
import { asRecord, nonEmptyString } from "@/lib/json-guards";
import { isStopWord, OPT_OUT_BUTTON } from "@/lib/opt-out";
import { phoneFromWhatsAppId } from "@/lib/phone-validator";

function array(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

/** Meta timestamps are Unix seconds in a string; the neutral events carry ISO strings. */
function isoTimestamp(value: unknown): string | undefined {
  const text = nonEmptyString(value);
  if (!text || !/^\d+$/.test(text)) return undefined;
  const date = new Date(Number(text) * 1000);
  return Number.isNaN(date.getTime()) ? undefined : date.toISOString();
}

const STATUSES: Record<string, IncomingMessageStatus> = {
  sent: "SENT",
  delivered: "DELIVERED",
  read: "READ",
  failed: "FAILED",
};

/** "<code> <title>", the way Meta's error is shown to the Operator. */
function failureReason(status: Record<string, unknown>): string {
  const error = asRecord(array(status.errors)[0]);
  const code = typeof error?.code === "number" || typeof error?.code === "string" ? String(error.code) : undefined;
  const title = nonEmptyString(error?.title) ?? nonEmptyString(error?.message);
  return [code, title].filter(Boolean).join(" ") || "Meta não informou o motivo";
}

function normalizeStatus(raw: unknown, providerAccountId: string): IncomingEvent | null {
  const status = asRecord(raw);
  const messageId = nonEmptyString(status?.id);
  const mapped = STATUSES[nonEmptyString(status?.status) ?? ""];
  if (!status || !messageId || !mapped) return null;

  return {
    kind: "message-status",
    providerAccountId,
    messageIds: [messageId],
    status: mapped,
    ...(mapped === "FAILED" ? { reason: failureReason(status) } : {}),
    timestamp: isoTimestamp(status.timestamp),
  };
}

/** The id we set on the quick-reply button, or the text of a plain reply. */
function optOutSource(message: Record<string, unknown>): "OPT_OUT_BUTTON" | "OPT_OUT_KEYWORD" | null {
  const buttonId =
    nonEmptyString(asRecord(message.button)?.payload) ??
    nonEmptyString(asRecord(asRecord(message.interactive)?.button_reply)?.id);
  if (buttonId === OPT_OUT_BUTTON.id) return "OPT_OUT_BUTTON";

  const text = nonEmptyString(asRecord(message.text)?.body);
  return text && isStopWord(text) ? "OPT_OUT_KEYWORD" : null;
}

function normalizeIncoming(raw: unknown, providerAccountId: string): IncomingEvent | null {
  const message = asRecord(raw);
  if (!message) return null;

  const source = optOutSource(message);
  const phone = phoneFromWhatsAppId(nonEmptyString(message.from) ?? "");
  // Any other reply changes nothing here, as with Evolution Go.
  if (!source || !phone) return null;

  return { kind: "opt-out", providerAccountId, phone, source, timestamp: isoTimestamp(message.timestamp) };
}

/**
 * Meta's WhatsApp webhook as provider-neutral events. Only the `messages`
 * field is read; every other field and shape yields no events, so Meta gets a
 * 200 and does not retry it.
 */
export function normalizeMetaWebhook(payload: unknown): IncomingEvent[] {
  const root = asRecord(payload);
  if (root?.object !== "whatsapp_business_account") return [];

  const events: IncomingEvent[] = [];
  for (const entry of array(root.entry)) {
    for (const change of array(asRecord(entry)?.changes)) {
      const field = asRecord(change);
      const value = asRecord(field?.value);
      const providerAccountId = nonEmptyString(asRecord(value?.metadata)?.phone_number_id);
      if (field?.field !== "messages" || !value || !providerAccountId) continue;

      for (const status of array(value.statuses)) {
        const event = normalizeStatus(status, providerAccountId);
        if (event) events.push(event);
      }
      for (const message of array(value.messages)) {
        const event = normalizeIncoming(message, providerAccountId);
        if (event) events.push(event);
      }
    }
  }
  return events;
}
