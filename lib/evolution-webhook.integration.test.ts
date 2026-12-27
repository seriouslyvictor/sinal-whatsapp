import { randomUUID } from "node:crypto";

import { MessageStatus } from "@prisma/client";
import { afterAll, afterEach, describe, expect, it } from "vitest";

import { EvolutionAPI } from "@/lib/evolution-api";
import { createEvolutionMessageSender } from "@/lib/evolution-message-sender";
import { handleEvolutionWebhook } from "@/lib/evolution-webhook-request";
import { createIncomingEventHandler } from "@/lib/incoming-events";
import { OPT_OUT_BUTTON, OPT_OUT_CONFIRMATION } from "@/lib/opt-out";
import { INSTITUTION_SENDER_ID } from "@/lib/sender-numbers";
import { ensureFixtureTemplateId, FIXTURE_CREATED_BY } from "@/lib/test-support/campaign-fixtures";
import { createTestPrismaClient } from "@/lib/test-support/test-prisma";

// The webhook route against real Postgres. Payloads follow Evolution Go's
// Message and Receipt events;
// the only double is Evolution Go's HTTP edge, which sends the confirmation.
const prisma = createTestPrismaClient("evolution-webhook");

const SECRET = "integration-only-secret";
const SENDER_PHONE = "5511987654300";

function fakeEvolution() {
  const sends: { path: string; number: string; text: string }[] = [];
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const path = new URL(String(input)).pathname;
    if (path === "/instance/status") return Response.json({ data: { Connected: true, LoggedIn: true, JID: `${SENDER_PHONE}@s.whatsapp.net` } });
    const body = JSON.parse(String(init?.body)) as { number: string; text: string; id: string };
    sends.push({ path, number: body.number, text: body.text });
    return Response.json({ message: "success", data: { Info: { ID: body.id } } });
  };
  return { sends, api: new EvolutionAPI("http://evolution.test", "admin-key", fetch) };
}

async function setup() {
  const instanceId = `instance-${randomUUID()}`;
  instanceIds.push(instanceId);
  await prisma.senderNumber.upsert({
    where: { id: INSTITUTION_SENDER_ID },
    create: { id: INSTITUTION_SENDER_ID, active: true, providerAccountId: instanceId, phone: SENDER_PHONE, credentials: { instanceName: "sinal-webhook-test", instanceId, instanceToken: "token" } },
    update: { active: true, providerAccountId: instanceId, phone: SENDER_PHONE, credentials: { instanceName: "sinal-webhook-test", instanceId, instanceToken: "token" } },
  });
  const evolution = fakeEvolution();
  const dependencies = {
    database: prisma,
    sender: createEvolutionMessageSender({ database: prisma, evolution: () => evolution.api }),
    secret: SECRET,
  };
  const post = async (payload: unknown, secret = SECRET) => {
    const response = await handleEvolutionWebhook(
      new Request("http://localhost/api/webhooks/evolution", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-evolution-webhook-secret": secret },
        body: JSON.stringify(payload),
      }),
      dependencies,
    );
    return { status: response.status, body: await response.json() };
  };
  return { instanceId, post, sends: evolution.sends, dependencies };
}

const instanceIds: string[] = [];
const phones: string[] = [];
const campaignIds: string[] = [];
let phoneCounter = 0;

/** A fresh Recipient phone per test, so Blocklist rows never collide. */
function recipient(): string {
  const phone = `55119${String(Date.now() % 10_000).padStart(4, "0")}${String(phoneCounter++ % 1000).padStart(4, "0")}`;
  phones.push(phone);
  return phone;
}

function inbound(instanceId: string, phone: string, message: Record<string, unknown>) {
  return {
    event: "Message",
    instanceId,
    data: {
      Info: { ID: `3A${randomUUID().replace(/-/g, "").slice(0, 18).toUpperCase()}`, Chat: `${phone}@s.whatsapp.net`, Sender: `${phone}@s.whatsapp.net`, IsFromMe: false, IsGroup: false, Timestamp: "2026-10-02T10:00:00-03:00" },
      Message: message,
    },
  };
}

const tap = { buttonsResponseMessage: { selectedButtonID: OPT_OUT_BUTTON.id, Response: { SelectedDisplayText: OPT_OUT_BUTTON.label }, type: 1 } };

async function sentMessage(phone: string, providerMessageId: string, status: MessageStatus = MessageStatus.SENT) {
  const campaign = await prisma.campaign.create({
    data: { name: "Webhook test", senderNumberId: INSTITUTION_SENDER_ID, senderPhone: SENDER_PHONE, templateId: await ensureFixtureTemplateId(prisma), createdBy: FIXTURE_CREATED_BY, totalContacts: 1, status: "RUNNING", sentCount: status === MessageStatus.SENT ? 1 : 0 },
  });
  campaignIds.push(campaign.id);
  const message = await prisma.message.create({ data: { campaignId: campaign.id, phone, renderedMessage: "Olá", status, messageId: providerMessageId } });
  return { campaign, message };
}

function receipt(instanceId: string, state: string, providerMessageId: string) {
  return { event: "Receipt", state, instanceId, data: { Chat: "5511900000000@s.whatsapp.net", IsFromMe: false, MessageIDs: [providerMessageId], Timestamp: "2026-10-02T10:01:00-03:00", Type: state.toLowerCase() } };
}

afterEach(async () => {
  await prisma.senderConnectionEvent.deleteMany({ where: { providerAccountId: { in: instanceIds.splice(0) } } });
  await prisma.blocklist.deleteMany({ where: { phone: { in: phones.splice(0) } } });
  await prisma.campaign.deleteMany({ where: { id: { in: campaignIds.splice(0) } } });
  await prisma.senderNumber.deleteMany({ where: { id: INSTITUTION_SENDER_ID } });
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe("status changes through the Evolution webhook", () => {
  it("moves a Message through Entregue and Lida, tolerating out-of-order and repeated receipts", async () => {
    const { instanceId, post } = await setup();
    const { campaign, message } = await sentMessage(recipient(), "3EB0AAAAAAAAAAAAAAAAAA");

    for (const [state, expected] of [["Read", "READ"], ["Delivered", "READ"], ["Read", "READ"]] as const) {
      expect((await post(receipt(instanceId, state, "3EB0AAAAAAAAAAAAAAAAAA"))).status).toBe(200);
      expect((await prisma.message.findUniqueOrThrow({ where: { id: message.id } })).status).toBe(expected);
    }
    const stored = await prisma.campaign.findUniqueOrThrow({ where: { id: campaign.id } });
    expect(stored).toMatchObject({ sentCount: 1, deliveredCount: 1, readCount: 1, status: "COMPLETED" });
  });

  it("records our own outgoing Message as Enviada", async () => {
    const { instanceId, post } = await setup();
    const { campaign, message } = await sentMessage(recipient(), "3EB0BBBBBBBBBBBBBBBBBB", MessageStatus.QUEUED);

    await post({ event: "SendMessage", instanceId, data: { Info: { ID: "3EB0BBBBBBBBBBBBBBBBBB", Chat: `${message.phone}@s.whatsapp.net`, IsFromMe: true, Timestamp: "2026-10-02T10:00:00-03:00" } } });

    expect((await prisma.message.findUniqueOrThrow({ where: { id: message.id } })).status).toBe("SENT");
    expect((await prisma.campaign.findUniqueOrThrow({ where: { id: campaign.id } })).sentCount).toBe(1);
  });

  it("keeps a Não entregue Message failed when a late receipt arrives", async () => {
    const { instanceId, post, dependencies } = await setup();
    const { campaign, message } = await sentMessage(recipient(), "3EB0CCCCCCCCCCCCCCCCCC");

    // Evolution Go never reports failures by webhook; this is the neutral event a provider that does (Meta) produces.
    await createIncomingEventHandler(dependencies).handle({ kind: "message-status", providerAccountId: instanceId, messageIds: ["3EB0CCCCCCCCCCCCCCCCCC"], status: "FAILED", reason: "Número sem WhatsApp" });
    await post(receipt(instanceId, "Delivered", "3EB0CCCCCCCCCCCCCCCCCC"));

    expect(await prisma.message.findUniqueOrThrow({ where: { id: message.id } })).toMatchObject({ status: "FAILED", errorMessage: "Número sem WhatsApp", messageId: null, sendAttemptedAt: null });
    expect(await prisma.campaign.findUniqueOrThrow({ where: { id: campaign.id } })).toMatchObject({ sentCount: 0, deliveredCount: 0, failedCount: 1, status: "COMPLETED" });
  });

  it.each([
    [MessageStatus.QUEUED, { status: "FAILED", sentCount: 0, failedCount: 1 }],
    [MessageStatus.DELIVERED, { status: "DELIVERED", sentCount: 0, failedCount: 0 }],
    [MessageStatus.READ, { status: "READ", sentCount: 0, failedCount: 0 }],
  ] as const)("applies a reported failure to a %s Message only while delivery is unconfirmed", async (status, expected) => {
    const { instanceId, dependencies } = await setup();
    const { campaign, message } = await sentMessage(recipient(), "3EB0EEEEEEEEEEEEEEEEEE", status);

    await createIncomingEventHandler(dependencies).handle({ kind: "message-status", providerAccountId: instanceId, messageIds: ["3EB0EEEEEEEEEEEEEEEEEE"], status: "FAILED", reason: "Número sem WhatsApp" });

    expect((await prisma.message.findUniqueOrThrow({ where: { id: message.id } })).status).toBe(expected.status);
    expect(await prisma.campaign.findUniqueOrThrow({ where: { id: campaign.id } })).toMatchObject({ sentCount: expected.sentCount, failedCount: expected.failedCount });
  });

  it("ignores events from another Evolution instance and rejects a wrong secret", async () => {
    const { post } = await setup();
    const { message } = await sentMessage(recipient(), "3EB0DDDDDDDDDDDDDDDDDD");

    expect((await post(receipt("someone-else", "Delivered", "3EB0DDDDDDDDDDDDDDDDDD"))).body.message).toBe("Foreign Evolution instance ignored");
    expect((await post(receipt("someone-else", "Delivered", "3EB0DDDDDDDDDDDDDDDDDD"), "wrong")).status).toBe(401);
    expect((await prisma.message.findUniqueOrThrow({ where: { id: message.id } })).status).toBe("SENT");
  });
});

describe("opt-outs through the Evolution webhook", () => {
  it("puts a Recipient who taps the button on the Blocklist and confirms once", async () => {
    const { instanceId, post, sends } = await setup();
    const phone = recipient();

    expect((await post(inbound(instanceId, phone, tap))).status).toBe(200);

    expect(await prisma.blocklist.findUnique({ where: { phone } })).toMatchObject({ source: "OPT_OUT_BUTTON" });
    expect(sends).toEqual([{ path: "/send/text", number: phone, text: OPT_OUT_CONFIRMATION }]);
  });

  it("opts out from the reply shape captured live from Evolution Go 0.7.2", async () => {
    const { instanceId, post, sends } = await setup();
    const phone = recipient();
    // Captured 2026-10-02 (numbers, ids and keys replaced): phone-number Chat, LID SenderAlt.
    const captured = {
      event: "Message", instanceId, instanceName: "sinal-live", instanceToken: "provider-instance-token",
      data: {
        Info: { AddressingMode: "pn", Chat: `${phone}@s.whatsapp.net`, ID: "AC7A7F9274FFA1AEDAD20AC59BAEF28E", IsFromMe: false, IsGroup: false, PushName: "Maria", RecipientAlt: "", Sender: `${phone}@s.whatsapp.net`, SenderAlt: "100000000000002@lid", ServerID: 0, Timestamp: "2026-10-02T17:45:32-03:00", Type: "text" },
        IsEdit: false, IsEphemeral: false, RetryCount: 0,
        Message: { conversation: "Sair", messageContextInfo: { deviceListMetadata: { recipientKeyHash: "AAAA", recipientTimestamp: 1790000000 } } },
      },
    };

    await post(captured);
    await post(captured); // Evolution re-delivers after a failed webhook attempt.

    expect(await prisma.blocklist.findMany({ where: { phone } })).toMatchObject([{ source: "OPT_OUT_KEYWORD" }]);
    expect(sends).toEqual([{ path: "/send/text", number: phone, text: OPT_OUT_CONFIRMATION }]);
  });

  it.each(["SAIR", "parar", " Cancelar ", "STOP", "Sáir"])("opts out a Recipient who replies %j", async (word) => {
    const { instanceId, post, sends } = await setup();
    const phone = recipient();

    await post(inbound(instanceId, phone, { conversation: word }));

    expect(await prisma.blocklist.findUnique({ where: { phone } })).toMatchObject({ source: "OPT_OUT_KEYWORD" });
    expect(sends).toHaveLength(1);
  });

  it("does not opt out a sentence that contains \"sair\"", async () => {
    const { instanceId, post, sends } = await setup();
    const phone = recipient();

    await post(inbound(instanceId, phone, { extendedTextMessage: { text: "Posso sair mais cedo hoje?" } }));

    expect(await prisma.blocklist.findUnique({ where: { phone } })).toBeNull();
    expect(sends).toHaveLength(0);
  });

  it("keeps one entry and sends one confirmation when a Recipient opts out again", async () => {
    const { instanceId, post, sends } = await setup();
    const phone = recipient();

    await post(inbound(instanceId, phone, tap));
    await post(inbound(instanceId, phone, { conversation: "SAIR" }));
    await post(inbound(instanceId, phone, tap));

    expect(await prisma.blocklist.findMany({ where: { phone } })).toMatchObject([{ source: "OPT_OUT_BUTTON" }]);
    expect(sends).toHaveLength(1);
  });

  it("keeps the opt-out when the confirmation cannot be sent", async () => {
    const { instanceId, post } = await setup();
    const phone = recipient();
    await prisma.senderNumber.update({ where: { id: INSTITUTION_SENDER_ID }, data: { phone: "5511900000001" } });

    expect((await post(inbound(instanceId, phone, tap))).status).toBe(200);

    expect(await prisma.blocklist.findUnique({ where: { phone } })).toMatchObject({ source: "OPT_OUT_BUTTON" });
  });
});

describe("connection events through the Evolution webhook", () => {
  const DAY_NS = 86_400 * 1_000_000_000;

  it("keeps WhatsApp's temporary ban, with its reason and when it ends", async () => {
    const { instanceId, post } = await setup();
    const before = Date.now();

    const response = await post({
      event: "TemporaryBan",
      instanceId,
      instanceToken: "never-kept",
      data: { Code: 101, Expire: DAY_NS, reason: "you sent too many messages to people who don't have you in their address books", expire: DAY_NS },
    });

    expect(response.status).toBe(200);
    const [ban, ...others] = await prisma.senderConnectionEvent.findMany({ where: { providerAccountId: instanceId } });
    expect(others).toEqual([]);
    expect(ban).toMatchObject({ phone: SENDER_PHONE, state: "temporary-ban", code: 101, reason: "you sent too many messages to people who don't have you in their address books", repeats: 1 });
    expect(ban.banExpiresAt!.getTime()).toBeGreaterThanOrEqual(before + 86_400_000);
    expect(ban.banExpiresAt!.getTime()).toBeLessThanOrEqual(Date.now() + 86_400_000);
  });

  it("collapses Evolution Go's reconnect loop into one row per event, keeping when it started", async () => {
    const { instanceId, post } = await setup();
    const disconnected = { event: "Disconnected", instanceId, data: {} };

    await post(disconnected);
    await post({ event: "LoggedOut", instanceId, data: { Reason: 401, reason: "logged out from another device" } });
    await post(disconnected);
    await post(disconnected);
    await post({ event: "Connected", instanceId, data: { status: "open" } });

    const rows = await prisma.senderConnectionEvent.findMany({ where: { providerAccountId: instanceId }, orderBy: { firstSeenAt: "asc" } });
    expect(rows.map(({ state, code, repeats }) => ({ state, code, repeats }))).toEqual([
      { state: "disconnected", code: null, repeats: 3 },
      { state: "logged-out", code: 401, repeats: 1 },
      { state: "connected", code: null, repeats: 1 },
    ]);
    expect(rows[0].lastSeenAt.getTime()).toBeGreaterThan(rows[0].firstSeenAt.getTime());
  });

  it("does not keep connection events from another Evolution instance", async () => {
    const { post } = await setup();

    expect((await post({ event: "LoggedOut", instanceId: "someone-else", data: { Reason: 401 } })).body.message).toBe("Foreign Evolution instance ignored");
    expect(await prisma.senderConnectionEvent.count({ where: { providerAccountId: "someone-else" } })).toBe(0);
  });
});
