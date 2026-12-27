import { createHmac, randomUUID } from "node:crypto";

import { MessageStatus } from "@prisma/client";
import { afterAll, afterEach, describe, expect, it } from "vitest";

import type { MessageSender } from "@/lib/message-sender";
import { handleMetaWebhook } from "@/lib/meta-webhook-request";
import { OPT_OUT_BUTTON, OPT_OUT_CONFIRMATION } from "@/lib/opt-out";
import { INSTITUTION_SENDER_ID } from "@/lib/sender-numbers";
import { ensureFixtureTemplateId, FIXTURE_CREATED_BY } from "@/lib/test-support/campaign-fixtures";
import {
  CAPTURED_FAILED_130497,
  CAPTURED_FAILED_MESSAGE_ID,
  CAPTURED_FAILED_PHONE_NUMBER_ID,
  incomingText,
  interactiveButtonReply,
  quickReplyButton,
} from "@/lib/test-support/meta-webhook-fixtures";
import { createTestPrismaClient } from "@/lib/test-support/test-prisma";

// The Meta webhook against real Postgres. The only double is the sender that
// would deliver the opt-out confirmation. Payloads: lib/test-support/meta-webhook-fixtures.ts.
const prisma = createTestPrismaClient("meta-webhook");

const APP_SECRET = "integration-only-app-secret";
const NUMBER_ID = CAPTURED_FAILED_PHONE_NUMBER_ID;

function setup() {
  const confirmations: string[] = [];
  const sender = {
    send: async (request: { recipient: string; text?: string }) => {
      confirmations.push(`${request.recipient}: ${request.text}`);
      return { messageId: null };
    },
  } as unknown as MessageSender;
  const dependencies = { database: prisma, sender, appSecret: APP_SECRET, phoneNumberId: NUMBER_ID };
  const post = async (payload: unknown, signWith: string | null = APP_SECRET) => {
    const body = JSON.stringify(payload);
    const response = await handleMetaWebhook(
      new Request("http://localhost/api/webhooks/meta", {
        method: "POST",
        headers: signWith === null ? {} : { "x-hub-signature-256": `sha256=${createHmac("sha256", signWith).update(body).digest("hex")}` },
        body,
      }),
      dependencies,
    );
    return { status: response.status, body: await response.json() };
  };
  return { post, confirmations };
}

const phones: string[] = [];
const campaignIds: string[] = [];
let phoneCounter = 0;

function recipient(): string {
  const phone = `55119${String(Date.now() % 10_000).padStart(4, "0")}${String(phoneCounter++ % 1000).padStart(4, "0")}`;
  phones.push(phone);
  return phone;
}

async function sentMessage(providerMessageId: string, status: MessageStatus = MessageStatus.SENT) {
  await prisma.senderNumber.upsert({
    where: { id: INSTITUTION_SENDER_ID },
    create: { id: INSTITUTION_SENDER_ID, active: true },
    update: {},
  });
  const campaign = await prisma.campaign.create({
    data: {
      name: "Meta webhook test",
      senderNumberId: INSTITUTION_SENDER_ID,
      senderPhone: "15550100004",
      templateId: await ensureFixtureTemplateId(prisma),
      createdBy: FIXTURE_CREATED_BY,
      totalContacts: 1,
      status: "RUNNING",
      sentCount: status === MessageStatus.SENT ? 1 : 0,
    },
  });
  campaignIds.push(campaign.id);
  const message = await prisma.message.create({
    data: { campaignId: campaign.id, phone: recipient(), renderedMessage: "Olá", status, messageId: providerMessageId },
  });
  return { campaign, message };
}

/** A statuses webhook for a Message of ours, in the documented shape. */
function statusWebhook(messageId: string, status: "delivered" | "read", timestamp: string) {
  return {
    object: "whatsapp_business_account",
    entry: [
      {
        id: "100000000000002",
        changes: [
          {
            field: "messages",
            value: {
              messaging_product: "whatsapp",
              metadata: { display_phone_number: "15550100004", phone_number_id: NUMBER_ID },
              statuses: [{ id: messageId, status, timestamp, recipient_id: "5511990000036" }],
            },
          },
        ],
      },
    ],
  };
}

/** The documented incoming-message shapes, re-pointed at our number. */
function atOurNumber<T>(payload: T): T {
  const copy = structuredClone(payload) as { entry: { changes: { value: { metadata: { phone_number_id: string } } }[] }[] };
  copy.entry[0].changes[0].value.metadata.phone_number_id = NUMBER_ID;
  return copy as T;
}

afterEach(async () => {
  await prisma.blocklist.deleteMany({ where: { phone: { in: phones.splice(0) } } });
  await prisma.campaign.deleteMany({ where: { id: { in: campaignIds.splice(0) } } });
  await prisma.senderNumber.deleteMany({ where: { id: INSTITUTION_SENDER_ID, providerAccountId: null } });
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe("status changes through the Meta webhook", () => {
  it("marks a Message Não entregue with Meta's reason for the captured 130497 failure", async () => {
    const { post } = setup();
    const { campaign, message } = await sentMessage(CAPTURED_FAILED_MESSAGE_ID, MessageStatus.QUEUED);

    expect((await post(CAPTURED_FAILED_130497)).status).toBe(200);

    expect(await prisma.message.findUniqueOrThrow({ where: { id: message.id } })).toMatchObject({
      status: "FAILED",
      errorMessage: "130497 Business account is restricted from messaging users in this country.",
    });
    expect(await prisma.campaign.findUniqueOrThrow({ where: { id: campaign.id } })).toMatchObject({ failedCount: 1, status: "COMPLETED" });
  });

  it("moves a Message through Entregue and Lida like Evolution's receipts, tolerating repeats", async () => {
    const { post } = setup();
    const id = `wamid.${randomUUID()}`;
    const { campaign, message } = await sentMessage(id);

    for (const [status, expected] of [["delivered", "DELIVERED"], ["read", "READ"], ["delivered", "READ"], ["read", "READ"]] as const) {
      expect((await post(statusWebhook(id, status, "1792635800"))).status).toBe(200);
      expect((await prisma.message.findUniqueOrThrow({ where: { id: message.id } })).status).toBe(expected);
    }
    expect(await prisma.campaign.findUniqueOrThrow({ where: { id: campaign.id } })).toMatchObject({
      sentCount: 1,
      deliveredCount: 1,
      readCount: 1,
      status: "COMPLETED",
    });
  });

  it("ignores another phone number's webhook", async () => {
    const { post } = setup();
    const id = `wamid.${randomUUID()}`;
    const { message } = await sentMessage(id);
    const foreign = statusWebhook(id, "read", "1792635800");
    foreign.entry[0].changes[0].value.metadata.phone_number_id = "999";

    expect((await post(foreign)).body.message).toBe("Event ignored");
    expect((await prisma.message.findUniqueOrThrow({ where: { id: message.id } })).status).toBe("SENT");
  });

  it.each([
    ["unsigned", null],
    ["signed with the wrong secret", "wrong"],
  ])("changes nothing for a %s POST", async (_name, signWith) => {
    const { post } = setup();
    const { message } = await sentMessage(CAPTURED_FAILED_MESSAGE_ID, MessageStatus.QUEUED);
    const phone = recipient();

    expect((await post(CAPTURED_FAILED_130497, signWith)).status).toBe(401);
    expect((await post(atOurNumber(incomingText("SAIR", phone)), signWith)).status).toBe(401);

    expect((await prisma.message.findUniqueOrThrow({ where: { id: message.id } })).status).toBe("QUEUED");
    expect(await prisma.blocklist.findUnique({ where: { phone } })).toBeNull();
  });
});

describe("opt-outs through the Meta webhook", () => {
  it("puts a Recipient who taps the quick-reply button on the Blocklist and confirms once", async () => {
    const { post, confirmations } = setup();
    const phone = recipient();

    expect((await post(atOurNumber(quickReplyButton(OPT_OUT_BUTTON.id, OPT_OUT_BUTTON.label, phone)))).status).toBe(200);
    await post(atOurNumber(quickReplyButton(OPT_OUT_BUTTON.id, OPT_OUT_BUTTON.label, phone)));

    expect(await prisma.blocklist.findUnique({ where: { phone } })).toMatchObject({ source: "OPT_OUT_BUTTON" });
    expect(confirmations).toEqual([`${phone}: ${OPT_OUT_CONFIRMATION}`]);
  });

  it("opts out an interactive button reply with our id", async () => {
    const { post } = setup();
    const phone = recipient();

    await post(atOurNumber(interactiveButtonReply(OPT_OUT_BUTTON.id, OPT_OUT_BUTTON.label, phone)));

    expect(await prisma.blocklist.findUnique({ where: { phone } })).toMatchObject({ source: "OPT_OUT_BUTTON" });
  });

  it("opts out a Recipient who replies with a stop word", async () => {
    const { post, confirmations } = setup();
    const phone = recipient();

    await post(atOurNumber(incomingText("Sair", phone)));

    expect(await prisma.blocklist.findUnique({ where: { phone } })).toMatchObject({ source: "OPT_OUT_KEYWORD" });
    expect(confirmations).toHaveLength(1);
  });

  it("does not opt out a sentence that contains sair or another button", async () => {
    const { post, confirmations } = setup();
    const phone = recipient();

    await post(atOurNumber(incomingText("Posso sair mais cedo hoje?", phone)));
    await post(atOurNumber(quickReplyButton("change-button", "Change", phone)));

    expect(await prisma.blocklist.findUnique({ where: { phone } })).toBeNull();
    expect(confirmations).toHaveLength(0);
  });
});
