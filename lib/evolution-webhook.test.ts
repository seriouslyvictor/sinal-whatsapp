import { describe, expect, it } from "vitest";

import {
  canonicalEvolutionChatJid,
  normalizeEvolutionWebhook,
} from "./evolution-webhook";

describe("canonicalEvolutionChatJid", () => {
  it("uses RecipientAlt to canonicalize an outbound LID chat", () => {
    expect(
      canonicalEvolutionChatJid({
        Chat: "123456789012345@lid",
        IsFromMe: true,
        RecipientAlt: "5511999999999:4@s.whatsapp.net",
      }),
    ).toBe("5511999999999@s.whatsapp.net");
  });

  it("uses SenderAlt to canonicalize an inbound LID chat", () => {
    expect(
      canonicalEvolutionChatJid({
        Chat: "123456789012345@lid",
        IsFromMe: false,
        SenderAlt: "5511888888888@s.whatsapp.net",
      }),
    ).toBe("5511888888888@s.whatsapp.net");
  });

  it("keeps an LID when Evolution Go did not provide a phone-number alias", () => {
    expect(
      canonicalEvolutionChatJid({
        Chat: "123456789012345@lid",
        IsFromMe: true,
      }),
    ).toBe("123456789012345@lid");
  });
});

describe("normalizeEvolutionWebhook", () => {
  it("normalizes Evolution Go's SendMessage event as SENT", () => {
    expect(
      normalizeEvolutionWebhook({
        event: "SendMessage",
        data: {
          Info: {
            ID: "3EB0000000000000000009",
            Chat: "5511999999999@s.whatsapp.net",
            IsFromMe: true,
            Timestamp: "2026-07-19T16:29:00-03:00",
          },
          Message: { conversation: "Oi!" },
        },
        instanceId: "demo-instance-id",
        instanceName: "sinal-demo",
        instanceToken: "provider-instance-token",
      }),
    ).toEqual({
      kind: "message-status",
      providerAccountId: "demo-instance-id",
      messageIds: ["3EB0000000000000000009"],
      status: "SENT",
      timestamp: "2026-07-19T16:29:00-03:00",
    });
  });

  it("normalizes an outbound Message event as SENT", () => {
    expect(
      normalizeEvolutionWebhook({
        event: "Message",
        data: {
          Info: {
            ID: "3EB0000000000000000010",
            Chat: "123456789012345@lid",
            IsFromMe: true,
            RecipientAlt: "5511999999999@s.whatsapp.net",
            Timestamp: "2026-07-19T16:30:00-03:00",
          },
        },
        instanceId: "demo-instance-id",
        instanceToken: "provider-instance-token",
      }),
    ).toEqual({
      kind: "message-status",
      providerAccountId: "demo-instance-id",
      messageIds: ["3EB0000000000000000010"],
      status: "SENT",
      timestamp: "2026-07-19T16:30:00-03:00",
    });
  });

  it("ignores an inbound Message that is not an opt-out", () => {
    expect(
      normalizeEvolutionWebhook({
        event: "Message",
        data: {
          Info: {
            ID: "inbound-id",
            Chat: "5511999999999@s.whatsapp.net",
            IsFromMe: false,
          },
        },
        instanceId: "demo-instance-id",
      }),
    ).toBeNull();
  });

  it("normalizes a Delivered Receipt with every acknowledged message id", () => {
    expect(
      normalizeEvolutionWebhook({
        event: "Receipt",
        state: "Delivered",
        data: {
          Chat: "5511999999999@s.whatsapp.net",
          Sender: "5511000000000:1@s.whatsapp.net",
          IsFromMe: false,
          MessageIDs: ["message-1", "message-2"],
          Timestamp: "2026-07-19T16:31:00-03:00",
          Type: "delivered",
        },
        instanceId: "demo-instance-id",
      }),
    ).toEqual({
      kind: "message-status",
      providerAccountId: "demo-instance-id",
      messageIds: ["message-1", "message-2"],
      status: "DELIVERED",
      timestamp: "2026-07-19T16:31:00-03:00",
    });
  });

  it.each(["Read", "ReadSelf"])(
    "normalizes a %s Receipt as READ",
    (state) => {
      expect(
        normalizeEvolutionWebhook({
          event: "Receipt",
          state,
          data: {
            Chat: "123456789012345@lid",
            IsFromMe: true,
            RecipientAlt: "5511999999999@s.whatsapp.net",
            MessageIDs: ["message-1"],
            Timestamp: "2026-07-19T16:32:00-03:00",
          },
          instanceId: "demo-instance-id",
        }),
      ).toEqual({
        kind: "message-status",
        providerAccountId: "demo-instance-id",
        messageIds: ["message-1"],
        status: "READ",
        timestamp: "2026-07-19T16:32:00-03:00",
      });
    },
  );

  it("ignores malformed, unsupported, and empty receipt events", () => {
    expect(normalizeEvolutionWebhook(null)).toBeNull();
    expect(normalizeEvolutionWebhook({ event: "Connected" })).toBeNull();
    expect(
      normalizeEvolutionWebhook({
        event: "Receipt",
        state: "Played",
        data: { MessageIDs: ["message-1"] },
        instanceId: "demo-instance-id",
      }),
    ).toBeNull();
    expect(
      normalizeEvolutionWebhook({
        event: "Receipt",
        state: "Delivered",
        data: { MessageIDs: [] },
        instanceId: "demo-instance-id",
      }),
    ).toBeNull();
  });
});

// Inbound shapes follow Evolution Go's Message event (pinned source, see
// docs/research/opt-out-buttons.md): the whatsmeow event marshalled as
// data.Info + data.Message.
function inbound(message: Record<string, unknown>, info: Record<string, unknown> = {}) {
  return {
    event: "Message",
    data: {
      Info: {
        ID: "3A5F0000000000000001",
        Chat: "5511987654321@s.whatsapp.net",
        Sender: "5511987654321@s.whatsapp.net",
        IsFromMe: false,
        IsGroup: false,
        PushName: "Maria",
        Timestamp: "2026-10-02T10:00:00-03:00",
        ...info,
      },
      Message: message,
    },
    instanceId: "demo-instance-id",
  };
}

const optOutTap = {
  interactiveResponseMessage: {
    body: { text: "Não quero receber avisos" },
    nativeFlowResponseMessage: {
      name: "quick_reply",
      paramsJSON: JSON.stringify({ display_text: "Não quero receber avisos", id: "optout" }),
      version: 3,
    },
    contextInfo: { stanzaId: "3EB0000000000000000010" },
  },
};

describe("normalizeEvolutionWebhook opt-outs", () => {
  it("turns a tap on the opt-out button into a button opt-out", () => {
    expect(normalizeEvolutionWebhook(inbound(optOutTap))).toEqual({
      kind: "opt-out",
      providerAccountId: "demo-instance-id",
      phone: "5511987654321",
      source: "OPT_OUT_BUTTON",
      timestamp: "2026-10-02T10:00:00-03:00",
    });
  });

  it("reads the tap on a reply-only ButtonsMessage, which is how /send/button sends reply buttons", () => {
    const tap = { buttonsResponseMessage: { selectedButtonID: "optout", Response: { SelectedDisplayText: "Não quero receber avisos" }, type: 1 } };
    expect(normalizeEvolutionWebhook(inbound(tap))).toMatchObject({ kind: "opt-out", phone: "5511987654321", source: "OPT_OUT_BUTTON" });
  });

  it("ignores a tap on any other button", () => {
    const other = {
      interactiveResponseMessage: {
        nativeFlowResponseMessage: { name: "quick_reply", paramsJSON: JSON.stringify({ display_text: "Ok", id: "ok" }) },
      },
    };
    expect(normalizeEvolutionWebhook(inbound(other))).toBeNull();
  });

  it.each([
    ["conversation", { conversation: "SAIR" }],
    ["conversation", { conversation: " parar " }],
    ["conversation", { conversation: "Cancelar" }],
    ["extended text", { extendedTextMessage: { text: "stop" } }],
  ])("turns a %s stop word into a keyword opt-out", (_kind, message) => {
    expect(normalizeEvolutionWebhook(inbound(message))).toMatchObject({
      kind: "opt-out",
      phone: "5511987654321",
      source: "OPT_OUT_KEYWORD",
    });
  });

  // Captured from Evolution Go 0.7.2 on 2026-10-02 (numbers, ids and keys replaced):
  // a phone-number Chat with a LID SenderAlt, and messageContextInfo beside the text.
  it.each([
    ["Sair", { kind: "opt-out", phone: "5511987654321", source: "OPT_OUT_KEYWORD", timestamp: "2026-10-02T17:45:32-03:00" }],
    ["Posso sair mais cedo?", null],
  ])("handles the captured reply %j", (conversation, expected) => {
    const captured = {
      event: "Message",
      instanceId: "demo-instance-id",
      instanceName: "sinal-live",
      instanceToken: "provider-instance-token",
      data: {
        Info: {
          AddressingMode: "pn", Category: "", Chat: "5511987654321@s.whatsapp.net", ID: "AC7A7F9274FFA1AEDAD20AC59BAEF28E",
          IsFromMe: false, IsGroup: false, MediaType: "", PushName: "Maria", RecipientAlt: "", Sender: "5511987654321@s.whatsapp.net",
          SenderAlt: "100000000000002@lid", ServerID: 0, Timestamp: "2026-10-02T17:45:32-03:00", Type: "text",
        },
        IsEdit: false, IsEphemeral: false, IsViewOnce: false, RetryCount: 0,
        Message: { conversation, messageContextInfo: { deviceListMetadata: { recipientKeyHash: "AAAA", recipientTimestamp: 1790000000 } } },
      },
    };
    const event = normalizeEvolutionWebhook(captured);
    if (expected === null) expect(event).toBeNull();
    else expect(event).toEqual({ providerAccountId: "demo-instance-id", ...expected });
  });

  it("does not opt out a sentence that merely contains a stop word", () => {
    expect(normalizeEvolutionWebhook(inbound({ conversation: "Posso sair mais cedo hoje?" }))).toBeNull();
  });

  it("ignores stop words we sent ourselves and stop words in groups", () => {
    expect(normalizeEvolutionWebhook(inbound({ conversation: "SAIR" }, { IsFromMe: true }))).toMatchObject({ kind: "message-status" });
    expect(normalizeEvolutionWebhook(inbound({ conversation: "SAIR" }, { IsGroup: true, Chat: "120363000000000000@g.us" }))).toBeNull();
  });

  it("finds the phone of a LID sender through SenderAlt", () => {
    const event = inbound({ conversation: "SAIR" }, { Chat: "123456789012345@lid", Sender: "123456789012345@lid", SenderAlt: "5511987654321@s.whatsapp.net" });
    expect(normalizeEvolutionWebhook(event)).toMatchObject({ kind: "opt-out", phone: "5511987654321" });
  });

  it("restores the ninth digit WhatsApp leaves out of older Brazilian mobile ids", () => {
    const event = inbound({ conversation: "SAIR" }, { Chat: "551187654321@s.whatsapp.net", Sender: "551187654321@s.whatsapp.net" });
    expect(normalizeEvolutionWebhook(event)).toMatchObject({ kind: "opt-out", phone: "5511987654321" });
  });

  it("ignores an opt-out whose sender has no phone number", () => {
    const event = inbound({ conversation: "SAIR" }, { Chat: "123456789012345@lid", Sender: "123456789012345@lid" });
    expect(normalizeEvolutionWebhook(event)).toBeNull();
  });
});

// Connection shapes follow Evolution Go's handlers for whatsmeow's TemporaryBan,
// LoggedOut, ConnectFailure, Disconnected and Connected events (pinned source
// 9337afc, pkg/whatsmeow/service/whatsmeow.go): the whatsmeow event marshalled
// as data, plus the lowercase `reason` Evolution Go adds. Expire is a Go
// time.Duration, so nanoseconds.
describe("normalizeEvolutionWebhook connection events", () => {
  const DAY_NS = 86_400 * 1_000_000_000;

  it("keeps WhatsApp's temporary ban with its code, reason and how long it lasts", () => {
    expect(
      normalizeEvolutionWebhook({
        event: "TemporaryBan",
        instanceId: "demo-instance-id",
        instanceToken: "never-kept",
        data: { Code: 101, Expire: DAY_NS, reason: "you sent too many messages to people who don't have you in their address books", expire: DAY_NS },
      }),
    ).toEqual({
      kind: "connection",
      providerAccountId: "demo-instance-id",
      state: "temporary-ban",
      code: 101,
      reason: "you sent too many messages to people who don't have you in their address books",
      banSeconds: 86_400,
    });
  });

  it("keeps a logout with WhatsApp's reason code", () => {
    expect(
      normalizeEvolutionWebhook({
        event: "LoggedOut",
        instanceId: "demo-instance-id",
        data: { OnConnect: true, Reason: 401, reason: "logged out from another device" },
      }),
    ).toEqual({ kind: "connection", providerAccountId: "demo-instance-id", state: "logged-out", code: 401, reason: "logged out from another device" });
  });

  it("keeps a refused connection with its code and message", () => {
    expect(
      normalizeEvolutionWebhook({
        event: "ConnectFailure",
        instanceId: "demo-instance-id",
        data: { Reason: 406, Message: "banned", Raw: null },
      }),
    ).toEqual({ kind: "connection", providerAccountId: "demo-instance-id", state: "connect-failure", code: 406, reason: "banned" });
  });

  it("keeps a plain disconnect and a reconnect, which carry no reason", () => {
    expect(normalizeEvolutionWebhook({ event: "Disconnected", instanceId: "demo-instance-id", data: {} })).toEqual({
      kind: "connection",
      providerAccountId: "demo-instance-id",
      state: "disconnected",
    });
    expect(normalizeEvolutionWebhook({ event: "Connected", instanceId: "demo-instance-id", data: { status: "open", jid: "5511987654300:27@s.whatsapp.net" } })).toEqual({
      kind: "connection",
      providerAccountId: "demo-instance-id",
      state: "connected",
    });
  });

  it("keeps the event when the code or the reason is missing", () => {
    expect(normalizeEvolutionWebhook({ event: "LoggedOut", instanceId: "demo-instance-id", data: { reason: "Logged out" } })).toEqual({
      kind: "connection",
      providerAccountId: "demo-instance-id",
      state: "logged-out",
      reason: "Logged out",
    });
    expect(normalizeEvolutionWebhook({ event: "TemporaryBan", instanceId: "demo-instance-id", data: { Code: 102, Expire: 0 } })).toEqual({
      kind: "connection",
      providerAccountId: "demo-instance-id",
      state: "temporary-ban",
      code: 102,
    });
  });
});
