import { describe, expect, it } from "vitest";

import { normalizeMetaWebhook } from "./meta-webhook";
import {
  CAPTURED_FAILED_130497,
  CAPTURED_FAILED_MESSAGE_ID,
  CAPTURED_FAILED_PHONE_NUMBER_ID,
  DELIVERED_STATUS,
  DOC_PHONE_NUMBER,
  incomingText,
  interactiveButtonReply,
  OTHER_FIELD,
  quickReplyButton,
  READ_STATUS,
  SENT_STATUS,
} from "./test-support/meta-webhook-fixtures";

describe("normalizeMetaWebhook", () => {
  it("turns the captured 130497 failure into a FAILED status with Meta's code and title", () => {
    expect(normalizeMetaWebhook(CAPTURED_FAILED_130497)).toEqual([
      {
        kind: "message-status",
        providerAccountId: CAPTURED_FAILED_PHONE_NUMBER_ID,
        messageIds: [CAPTURED_FAILED_MESSAGE_ID],
        status: "FAILED",
        reason: "130497 Business account is restricted from messaging users in this country.",
        timestamp: "2026-10-22T02:22:41.000Z",
      },
    ]);
  });

  it.each([
    [SENT_STATUS, "SENT", "2025-06-15T23:27:53.000Z"],
    [DELIVERED_STATUS, "DELIVERED", "2025-06-18T16:22:53.000Z"],
    [READ_STATUS, "READ", "2025-06-15T23:28:19.000Z"],
  ] as const)("reads a documented status as %s", (payload, status, timestamp) => {
    const [event] = normalizeMetaWebhook(payload);
    expect(event).toMatchObject({ kind: "message-status", providerAccountId: DOC_PHONE_NUMBER, status, timestamp });
    expect(event).not.toHaveProperty("reason");
  });

  it("opts out on the quick-reply button carrying our payload", () => {
    expect(normalizeMetaWebhook(quickReplyButton("optout", "Não quero receber avisos", "5511987654321"))).toEqual([
      { kind: "opt-out", providerAccountId: DOC_PHONE_NUMBER, phone: "5511987654321", source: "OPT_OUT_BUTTON", timestamp: "2024-04-30T20:46:43.000Z" },
    ]);
  });

  it("opts out on an interactive button reply with our id", () => {
    expect(normalizeMetaWebhook(interactiveButtonReply("optout", "Não quero receber avisos", "5511987654321"))).toMatchObject([
      { kind: "opt-out", phone: "5511987654321", source: "OPT_OUT_BUTTON" },
    ]);
  });

  it.each(["SAIR", " parar ", "Cancelar", "stop"])("opts out on the stop word %j", (word) => {
    expect(normalizeMetaWebhook(incomingText(word, "5511987654321"))).toMatchObject([
      { kind: "opt-out", phone: "5511987654321", source: "OPT_OUT_KEYWORD" },
    ]);
  });

  it.each([
    ["another button", quickReplyButton("change-button", "Change", "5511987654321")],
    ["a sentence with a stop word in it", incomingText("Posso sair mais cedo?", "5511987654321")],
    ["an ordinary reply", incomingText("Does it come in another color?", "5511987654321")],
    ["a field we don't read", OTHER_FIELD],
    ["an unrelated object", { object: "page", entry: [] }],
    ["garbage", "nope"],
    ["null", null],
  ])("emits nothing for %s", (_name, payload) => {
    expect(normalizeMetaWebhook(payload)).toEqual([]);
  });

  it("collects every event of a batched webhook", () => {
    const batched = {
      object: "whatsapp_business_account",
      entry: [CAPTURED_FAILED_130497.entry[0], READ_STATUS.entry[0]],
    };
    expect(normalizeMetaWebhook(batched).map((event) => event.kind === "message-status" && event.status)).toEqual(["FAILED", "READ"]);
  });
});
