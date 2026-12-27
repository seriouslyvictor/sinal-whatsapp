import { randomUUID } from "node:crypto";

import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";

import { EvolutionAPI } from "@/lib/evolution-api";
import { EVOLUTION_CAPABILITIES } from "@/lib/evolution-capabilities";
import { createEvolutionMessageSender } from "@/lib/evolution-message-sender";
import { fakeJpeg, fakePng } from "@/lib/test-support/image-fixtures";
import { createTestPrismaClient } from "@/lib/test-support/test-prisma";
import { INSTITUTION_SENDER_ID } from "@/lib/sender-numbers";
import {
  MessageNotSentError,
  MessageSenderConnectionError,
  RECIPIENT_WITHOUT_WHATSAPP,
  RecipientUnreachableError,
} from "@/lib/message-sender";
import { OPT_OUT_BUTTON, OPT_OUT_CONFIRMATION, OPT_OUT_FOOTER, OPT_OUT_LINE } from "@/lib/opt-out";

// Real Postgres for the Connection row; only Evolution Go's HTTP edge is
// faked, answering as its /send/text, /send/button and /send/media contracts do
//.
const prisma = createTestPrismaClient("evolution-message-sender");

const INSTANCE_NAME = "demo-sender-test";
const KNOWN_ID = "3EB0123456789ABCDEF012";
const BUTTON_ID = "3EB0FEDCBA9876543210AB";

type Request = { path: string; body: Record<string, unknown> };

// POST /user/check as Evolution Go 0.7.2 answers for
// one number with WhatsApp and one without; both numbers and the LID are
// replaced. Results come back in their own order, each Query echoing the number
// with a "+" and the JID suffix.
const CAPTURED_USER_CHECK = {
  data: {
    Users: [
      { Query: "+5511900000099@s.whatsapp.net", IsInWhatsapp: false, JID: "5511900000099@s.whatsapp.net", RemoteJID: "+5511900000099@s.whatsapp.net", LID: null, VerifiedName: "" },
      { Query: "+5511987654321@s.whatsapp.net", IsInWhatsapp: true, JID: "5511987654321@s.whatsapp.net", RemoteJID: "5511987654321@s.whatsapp.net", LID: "100000000000001@lid", VerifiedName: "" },
    ],
  },
  message: "success",
};

const PNG = fakePng();

// /send/media takes a multipart upload; its text fields and the file arrive as form parts.
async function readBody(init: RequestInit | undefined): Promise<Record<string, unknown>> {
  if (!(init?.body instanceof FormData)) return JSON.parse(String(init?.body)) as Record<string, unknown>;
  const body: Record<string, unknown> = {};
  for (const [key, value] of init.body.entries()) {
    body[key] = typeof value === "string" ? value : { name: value.name, type: value.type, bytes: Array.from(new Uint8Array(await value.arrayBuffer())) };
  }
  return body;
}

// /send/text echoes the pre-assigned id; /send/button ignores any id and
// returns one Evolution Go generated.
function setup({
  quickReplyButtons = false,
  sendAnswer,
  presenceAnswer,
  connected = () => true,
}: {
  quickReplyButtons?: boolean;
  sendAnswer?: () => Response;
  presenceAnswer?: () => Response;
  connected?: () => boolean;
} = {}) {
  const order: string[] = [];
  const requests: Request[] = [];
  const statusChecks: string[] = [];
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const path = new URL(String(input)).pathname;
    if (path === "/instance/status") {
      statusChecks.push(path);
      return Response.json({
        data: connected()
          ? { Connected: true, LoggedIn: true, JID: "5511987654300@s.whatsapp.net" }
          : { Connected: false, LoggedIn: false, JID: "" },
      });
    }
    const body = await readBody(init);
    if (sendAnswer && path.startsWith("/send/")) return sendAnswer();
    if (path === "/user/check") {
      requests.push({ path, body });
      return Response.json(CAPTURED_USER_CHECK);
    }
    // ChatPresence answers {message, data: {timestamp}} (evolution-go@9337afc pkg/message/handler/message_handler.go).
    if (path === "/message/presence") {
      if (presenceAnswer) return presenceAnswer();
      requests.push({ path, body });
      return Response.json({ message: "success", data: { timestamp: "now" } });
    }
    if (path === "/send/media" && (!body.file || body.type !== "image")) return Response.json({ error: body.file ? "media type is required" : "file is required" }, { status: 400 });
    order.push(`fetch:${path}`);
    requests.push({ path, body });
    const id = path === "/send/button" ? BUTTON_ID : body.id;
    const type = path === "/send/button" ? "ButtonMessage" : path === "/send/media" ? "ImageMessage" : "text";
    return new Response(JSON.stringify({ message: "success", data: { Info: { ID: id, Type: type } } }), { status: 200 });
  };
  const evolution = new EvolutionAPI("http://evolution.test", "admin-key", fetch);
  const sender = createEvolutionMessageSender({ database: prisma, evolution: () => evolution, quickReplyButtons });
  const recordSendAttempt = async (id: string | null) => {
    order.push(`record:${id}`);
  };
  return { sender, order, requests, statusChecks, recordSendAttempt, evolution };
}

const senderNumber = { id: INSTITUTION_SENDER_ID, phone: "5511987654300" };

async function connectAs(instanceName: string) {
  const instanceId = `instance-${randomUUID()}`;
  await prisma.senderNumber.upsert({
    where: { id: INSTITUTION_SENDER_ID },
    create: { id: INSTITUTION_SENDER_ID, active: true, providerAccountId: instanceId, phone: "5511987654300", credentials: { instanceName, instanceId, instanceToken: "token" } },
    update: { active: true, providerAccountId: instanceId, phone: "5511987654300", credentials: { instanceName, instanceId, instanceToken: "token" } },
  });
}

beforeAll(async () => {
  await prisma.$connect();
});

afterEach(async () => {
  await prisma.senderNumber.deleteMany({ where: { id: INSTITUTION_SENDER_ID } });
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe("Evolution message sender", () => {
  it("declares Evolution's capabilities", () => {
    expect(setup().sender.capabilities).toEqual({ ...EVOLUTION_CAPABILITIES, supportsQuickReplyButtons: false });
    expect(setup({ quickReplyButtons: true }).sender.capabilities.supportsQuickReplyButtons).toBe(true);
    expect(EVOLUTION_CAPABILITIES).toMatchObject({
      pacing: { minGapSeconds: 20, maxGapSeconds: 40 },
      typingIndicator: true,
      dailyMaximum: 100,
      approvalMode: "simulated",
    });
  });

  it("shows digitando… through POST /message/presence with state composing and the duration in milliseconds", async () => {
    await connectAs(INSTANCE_NAME);
    const { sender, requests } = setup();

    await sender.showTyping!({ senderNumber, recipient: "5511987654300", seconds: 3 });

    expect(requests).toEqual([{ path: "/message/presence", body: { number: "5511987654300", state: "composing", isAudio: false, delay: 3000 } }]);
  });

  it("does not show digitando… when the Número de envio changed", async () => {
    await connectAs(INSTANCE_NAME);
    const { sender, requests } = setup();

    await expect(sender.showTyping!({ senderNumber: { id: INSTITUTION_SENDER_ID, phone: "5511999999999" }, recipient: "5511987654300", seconds: 3 })).rejects.toBeInstanceOf(MessageSenderConnectionError);
    expect(requests).toEqual([]);
  });

  it("records a freshly generated provider id before sending text with the stop-word line, and returns it", async () => {
    await connectAs(INSTANCE_NAME);
    const { sender, order, requests, recordSendAttempt } = setup();

    const providerMessageId = await sender.send({ senderNumber, recipient: "5511987654300", text: "Olá", optOut: true, providerMessageId: null, recordSendAttempt });

    expect(providerMessageId).toMatch(/^3EB0[0-9A-F]{18}$/);
    expect(order).toEqual([`record:${providerMessageId}`, "fetch:/send/text"]);
    expect(requests).toEqual([{ path: "/send/text", body: { number: "5511987654300", text: `Olá

${OPT_OUT_LINE}`, id: providerMessageId } }]);
  });

  it("reports a Recipient without WhatsApp as unreachable, for good", async () => {
    await connectAs(INSTANCE_NAME);
    // As Evolution Go 0.7.2 answers with CHECK_USER_EXISTS=true, number replaced.
    const { sender, recordSendAttempt } = setup({
      sendAnswer: () => Response.json({ error: "number +5511900000099@s.whatsapp.net is not registered on WhatsApp" }, { status: 500 }),
    });

    const sending = sender.send({ senderNumber, recipient: "5511900000099", text: "Olá", optOut: false, providerMessageId: null, recordSendAttempt });

    await expect(sending).rejects.toBeInstanceOf(RecipientUnreachableError);
    await expect(sending).rejects.toMatchObject({ retryable: false, message: RECIPIENT_WITHOUT_WHATSAPP });
  });

  it("finds which numbers have no WhatsApp through POST /user/check", async () => {
    await connectAs(INSTANCE_NAME);
    const { sender, requests } = setup();

    const without = await sender.findWithoutWhatsApp!(["5511987654321", "5511900000099"]);

    expect([...without]).toEqual(["5511900000099"]);
    expect(requests).toEqual([{ path: "/user/check", body: { number: ["5511987654321", "5511900000099"] } }]);
  });

  it("keeps any other Evolution failure as it was", async () => {
    await connectAs(INSTANCE_NAME);
    const { sender, recordSendAttempt } = setup({ sendAnswer: () => Response.json({ error: "internal error" }, { status: 500 }) });

    const sending = sender.send({ senderNumber, recipient: "5511987654300", text: "Olá", optOut: false, providerMessageId: null, recordSendAttempt });

    await expect(sending).rejects.toThrow(/Evolution Go error \(500\)/);
    await expect(sending).rejects.not.toBeInstanceOf(MessageNotSentError);
  });

  it("sends the text alone when no opt-out is wanted, even with buttons on", async () => {
    await connectAs(INSTANCE_NAME);
    const { sender, requests, recordSendAttempt } = setup({ quickReplyButtons: true });

    await sender.send({ senderNumber, recipient: "5511987654300", text: OPT_OUT_CONFIRMATION, optOut: false, providerMessageId: null, recordSendAttempt });

    expect(requests).toMatchObject([{ path: "/send/text", body: { text: OPT_OUT_CONFIRMATION } }]);
  });

  it("records an attempt without an id before sending the opt-out button, and returns Evolution's id", async () => {
    await connectAs(INSTANCE_NAME);
    const { sender, order, requests, recordSendAttempt } = setup({ quickReplyButtons: true });

    const providerMessageId = await sender.send({ senderNumber, recipient: "5511987654300", text: "Olá", optOut: true, providerMessageId: null, recordSendAttempt });

    expect(providerMessageId).toBe(BUTTON_ID);
    expect(order).toEqual(["record:null", "fetch:/send/button"]);
    expect(requests).toEqual([{
      path: "/send/button",
      body: {
        number: "5511987654300",
        title: "Aviso",
        description: "Olá",
        footer: OPT_OUT_FOOTER,
        buttons: [{ type: "reply", displayText: OPT_OUT_BUTTON.label, id: OPT_OUT_BUTTON.id }],
      },
    }]);
  });

  it("reuses the persisted provider id on a text retry without recording another attempt", async () => {
    await connectAs(INSTANCE_NAME);
    const { sender, requests } = setup();

    const providerMessageId = await sender.send({
      senderNumber, recipient: "5511987654300", text: "Olá", optOut: true, providerMessageId: KNOWN_ID,
      recordSendAttempt: async () => { throw new Error("must not record again"); },
    });

    expect(providerMessageId).toBe(KNOWN_ID);
    expect(requests.map((request) => request.body.id)).toEqual([KNOWN_ID]);
  });

  it("sends the image with the rendered body and the stop-word line as its caption", async () => {
    await connectAs(INSTANCE_NAME);
    const { sender, order, requests, recordSendAttempt } = setup();

    const providerMessageId = await sender.send({ senderNumber, recipient: "5511987654300", text: "Olá", image: PNG, optOut: true, providerMessageId: null, recordSendAttempt });

    expect(providerMessageId).toMatch(/^3EB0[0-9A-F]{18}$/);
    expect(order).toEqual([`record:${providerMessageId}`, "fetch:/send/media"]);
    expect(requests).toEqual([{
      path: "/send/media",
      body: {
        number: "5511987654300",
        type: "image",
        caption: `Olá

${OPT_OUT_LINE}`,
        id: providerMessageId,
        file: { name: "image.png", type: "image/png", bytes: Array.from(PNG.bytes) },
      },
    }]);
  });

  it("keeps the stop-word line on an image even when buttons are on, since a button message carries no image", async () => {
    await connectAs(INSTANCE_NAME);
    const { sender, requests, recordSendAttempt } = setup({ quickReplyButtons: true });

    await sender.send({ senderNumber, recipient: "5511987654300", text: "Olá", image: PNG, optOut: true, providerMessageId: null, recordSendAttempt });

    expect(requests.map((request) => request.path)).toEqual(["/send/media"]);
    expect(requests[0].body.caption).toBe(`Olá

${OPT_OUT_LINE}`);
  });

  it("sends the image with a JPEG name for a JPEG", async () => {
    await connectAs(INSTANCE_NAME);
    const { sender, requests, recordSendAttempt } = setup();

    await sender.send({ senderNumber, recipient: "5511987654300", text: "Olá", image: fakeJpeg(), optOut: true, providerMessageId: null, recordSendAttempt });

    expect(requests[0].body.file).toMatchObject({ name: "image.jpg", type: "image/jpeg" });
  });

  it("reuses the persisted provider id on an image retry without recording another attempt", async () => {
    await connectAs(INSTANCE_NAME);
    const { sender, requests } = setup();

    const providerMessageId = await sender.send({
      senderNumber, recipient: "5511987654300", text: "Olá", image: PNG, optOut: true, providerMessageId: KNOWN_ID,
      recordSendAttempt: async () => { throw new Error("must not record again"); },
    });

    expect(providerMessageId).toBe(KNOWN_ID);
    expect(requests).toMatchObject([{ path: "/send/media", body: { id: KNOWN_ID } }]);
  });

  it("does not send an image when recording the attempt fails", async () => {
    await connectAs(INSTANCE_NAME);
    const { sender, requests } = setup();

    await expect(
      sender.send({ senderNumber, recipient: "5511987654300", text: "Olá", image: PNG, optOut: true, providerMessageId: null, recordSendAttempt: async () => { throw new Error("database unavailable"); } }),
    ).rejects.toThrow("database unavailable");
    expect(requests).toHaveLength(0);
  });

  it("does not repeat a button send whose provider id is already known", async () => {
    await connectAs(INSTANCE_NAME);
    const { sender, requests } = setup({ quickReplyButtons: true });

    const providerMessageId = await sender.send({
      senderNumber, recipient: "5511987654300", text: "Olá", optOut: true, providerMessageId: BUTTON_ID,
      recordSendAttempt: async () => { throw new Error("must not record again"); },
    });

    expect(providerMessageId).toBe(BUTTON_ID);
    expect(requests).toHaveLength(0);
  });

  it.each([false, true])("does not send when recording the attempt fails (buttons %s)", async (quickReplyButtons) => {
    await connectAs(INSTANCE_NAME);
    const { sender, requests } = setup({ quickReplyButtons });

    await expect(
      sender.send({
        senderNumber, recipient: "5511987654300", text: "Olá", optOut: true, providerMessageId: null,
        recordSendAttempt: async () => { throw new Error("database unavailable"); },
      }),
    ).rejects.toThrow("database unavailable");
    expect(requests).toHaveLength(0);
  });

  it("does not send through a Connection removed after it was checked", async () => {
    await connectAs(INSTANCE_NAME);
    const { sender, requests, recordSendAttempt } = setup();
    await sender.assertConnection();
    await prisma.senderNumber.deleteMany({ where: { id: INSTITUTION_SENDER_ID } });

    await expect(
      sender.send({ senderNumber, recipient: "5511987654300", text: "Olá", optOut: true, providerMessageId: KNOWN_ID, recordSendAttempt }),
    ).rejects.toBeInstanceOf(MessageSenderConnectionError);
    expect(requests).toHaveLength(0);
  });

  it("accepts when a Connection exists", async () => {
    await connectAs(INSTANCE_NAME);

    await expect(setup().sender.assertConnection()).resolves.toBeDefined();
  });

  it("rejects when no Connection exists", async () => {
    await expect(setup().sender.assertConnection()).rejects.toBeInstanceOf(
      MessageSenderConnectionError,
    );
  });

  it("reuses a verified connection handle across showTyping and send without repeating getConnectionStatus or findUnique", async () => {
    await connectAs(INSTANCE_NAME);
    const senderNumberOps: string[] = [];
    const trackedDatabase = {
      senderNumber: new Proxy(prisma.senderNumber, {
        get(target, prop, receiver) {
          const value = Reflect.get(target, prop, receiver);
          if (typeof prop === "string" && typeof value === "function") {
            return (...args: unknown[]) => {
              senderNumberOps.push(prop);
              return (value as (...a: unknown[]) => unknown).apply(target, args);
            };
          }
          return value;
        },
      }),
      campaign: prisma.campaign,
      $transaction: prisma.$transaction.bind(prisma),
      warmUp: prisma.warmUp,
    };
    const { statusChecks, requests, recordSendAttempt, evolution } = setup();
    const sender = createEvolutionMessageSender({ database: trackedDatabase, evolution: () => evolution });

    const connection = await sender.assertConnection(senderNumber);
    await sender.showTyping!({ senderNumber, connection, recipient: "5511987654300", seconds: 3 });
    await sender.send({ senderNumber, connection, recipient: "5511987654300", text: "Olá", optOut: false, providerMessageId: null, recordSendAttempt });

    expect(statusChecks).toEqual(["/instance/status"]);
    expect(senderNumberOps.filter((op) => op === "findFirst")).toHaveLength(1);
    expect(senderNumberOps.filter((op) => op === "findUnique")).toHaveLength(0);
    expect(requests.map((request) => request.path)).toEqual(["/message/presence", "/send/text"]);
  });

  it("falls back to activeConnection when a handle does not match senderNumber", async () => {
    await connectAs(INSTANCE_NAME);
    const { sender, statusChecks, requests, recordSendAttempt } = setup();
    const connection = await sender.assertConnection(senderNumber);

    await expect(
      sender.send({
        senderNumber: { id: INSTITUTION_SENDER_ID, phone: "5511999999999" },
        connection,
        recipient: "5511987654300",
        text: "Olá",
        optOut: false,
        providerMessageId: null,
        recordSendAttempt,
      }),
    ).rejects.toMatchObject({ name: "MessageSenderConnectionError", reason: "changed" });
    expect(statusChecks).toHaveLength(2);
    expect(requests).toHaveLength(0);
  });

  it("classifies a disconnect during showTyping or send via a single fallback connection check", async () => {
    await connectAs(INSTANCE_NAME);
    let isConnected = true;
    const { sender, statusChecks, recordSendAttempt } = setup({
      connected: () => isConnected,
      presenceAnswer: () => Response.json({ error: "instance not connected" }, { status: 500 }),
      sendAnswer: () => Response.json({ error: "instance not connected" }, { status: 500 }),
    });

    const connection = await sender.assertConnection(senderNumber);
    isConnected = false;

    await expect(
      sender.showTyping!({ senderNumber, connection, recipient: "5511987654300", seconds: 3 }),
    ).rejects.toMatchObject({ name: "MessageSenderConnectionError", reason: "disconnected" });
    expect(statusChecks).toHaveLength(2);

    await expect(
      sender.send({ senderNumber, connection, recipient: "5511987654300", text: "Olá", optOut: false, providerMessageId: null, recordSendAttempt }),
    ).rejects.toMatchObject({ name: "MessageSenderConnectionError", reason: "disconnected" });
    expect(statusChecks).toHaveLength(3);
  });
});
