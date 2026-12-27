import { randomUUID } from "node:crypto";

import { PrismaPg } from "@prisma/adapter-pg";
import {
  CampaignStatus,
  MessageStatus,
  PrismaClient,
  type Prisma,
} from "@prisma/client";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { POST as receiveWebhook } from "@/app/api/webhooks/evolution/route";
import { GET as readEnvio } from "@/app/api/campaigns/[id]/route";
import { getPrisma } from "@/lib/prisma";

import {
  CampaignExecutionError,
  UNCONFIRMED_SEND_MESSAGE,
  createCampaignExecutor,
  type CampaignExecutorDatabase,
} from "@/lib/campaign-executor";
import { EvolutionAPI } from "@/lib/evolution-api";
import { createEvolutionMessageSender } from "@/lib/evolution-message-sender";
import { INSTITUTION_SENDER_ID } from "@/lib/sender-numbers";
import { NOTICES_CARRY_OPT_OUT } from "@/lib/opt-out";
import { fakePng } from "@/lib/test-support/image-fixtures";
import { ensureFixtureTemplateId, ensureFixtureSenderNumber, FIXTURE_CREATED_BY, FIXTURE_TEMPLATE_NAME } from "@/lib/test-support/campaign-fixtures";
import { assertTestDatabaseUrl, createTestPrismaClient } from "@/lib/test-support/test-prisma";
import { MetaCloudAPI } from "@/lib/meta-cloud-api";
import { createMetaMessageSender, metaTemplateName } from "@/lib/meta-message-sender";
import { CAPTURED, createFakeGraph, THROUGHPUT_LIMIT } from "@/lib/test-support/meta-graph-fake";
import { createHmac } from "node:crypto";
import { handleMetaWebhook } from "@/lib/meta-webhook-request";
import { pruneHeldMessageStatuses } from "@/lib/incoming-events";

// Runs against a real, migrated Postgres (the CI service, or a throwaway
// postgres:16 container locally) so advisory locks and conditional claims
// behave exactly as in production. It rewrites the singleton Connection row,
// so it refuses any database that is not clearly a test database.
const prisma = createTestPrismaClient("campaign-executor");

const INSTANCE_NAME = "demo-executor-test";
const INSTANCE_TOKEN = "token";
const PERSISTED_ID = "3EB0123456789ABCDEF012";

type CampaignOverrides = Partial<Prisma.CampaignUncheckedCreateInput>;

// The only double is Evolution Go's HTTP edge, which cannot run in CI. Behind
// it sit the real Evolution adapter and the real EvolutionAPI client, so the
// executor sees exactly what Evolution's contract produces: /send/text echoes
// the pre-assigned id as data.Info.ID, and a failure is a non-2xx response the
// client raises as an EvolutionAPIError.
function createFakeEvolutionServer({ omitStatusJid = false }: { omitStatusJid?: boolean } = {}) {
  const sends: { path: string; phone: string; text: string; providerMessageId: string; file?: { type: string; bytes: number[] } }[] = [];
  const presences: { phone: string; state: string; delay: number }[] = [];
  const statusRequests: string[] = [];
  let presenceFailure = false;
  let nextFailure: { status: number; body: string } | null = null;
  let generated = 0;
  // How many more /instance/status checks answer "connected"; null is always.
  let connectedChecksLeft: number | null = null;
  let disconnectOnSend = false;

  const isDisconnected = () => connectedChecksLeft === 0;

  const fetch: typeof globalThis.fetch = async (input, init) => {
    const url = new URL(String(input));
    if (url.pathname === "/instance/status") {
      statusRequests.push(url.pathname);
      const connected = connectedChecksLeft === null || connectedChecksLeft > 0;
      if (connectedChecksLeft !== null && connectedChecksLeft > 0) connectedChecksLeft -= 1;
      // Disconnected shape: WhatsApp unlinked the device, as on 2026-11-10.
      return Response.json({
        data: connected
          ? (omitStatusJid ? { Connected: true, LoggedIn: true } : { Connected: true, LoggedIn: true, JID: "5511987654300@s.whatsapp.net" })
          : { Connected: false, LoggedIn: false, JID: "" },
      });
    }
    if (url.pathname.startsWith("/instance/info/") && init?.method === "GET") {
      statusRequests.push(url.pathname);
      return Response.json({ data: { jid: "5511987654300@s.whatsapp.net" } });
    }
    if (url.pathname === "/message/presence" && init?.method === "POST") {
      if (isDisconnected()) return Response.json({ error: "instance not connected" }, { status: 500 });
      if (presenceFailure) return new Response("chat presence failed", { status: 500 });
      const body = JSON.parse(String(init.body));
      presences.push({ phone: body.number, state: body.state, delay: body.delay });
      // Success shape: evolution-go@9337afc pkg/message/handler/message_handler.go ChatPresence.
      return Response.json({ message: "success", data: { timestamp: "now" } });
    }
    if (!["/send/text", "/send/button", "/send/media"].includes(url.pathname) || init?.method !== "POST") {
      return new Response("not found", { status: 404 });
    }
    const headers = new Headers(init.headers);
    if (headers.get("apikey") !== INSTANCE_TOKEN || !headers.get("instanceId")) {
      return new Response("unauthorized", { status: 401 });
    }
    if (disconnectOnSend) {
      connectedChecksLeft = 0;
      disconnectOnSend = false;
      return Response.json({ error: "instance not connected" }, { status: 500 });
    }
    if (isDisconnected()) {
      return Response.json({ error: "instance not connected" }, { status: 500 });
    }
    if (nextFailure) {
      const failure = nextFailure;
      nextFailure = null;
      return new Response(failure.body, { status: failure.status });
    }
    // /send/media is a multipart upload; the others are JSON.
    let file: { type: string; bytes: number[] } | undefined;
    let body: { number: string; text?: string; description?: string; caption?: string; id?: string };
    if (init.body instanceof FormData) {
      const form = init.body;
      const upload = form.get("file");
      if (!(upload instanceof Blob)) return Response.json({ error: "file is required" }, { status: 400 });
      if (form.get("type") !== "image") return Response.json({ error: "media type is required" }, { status: 400 });
      file = { type: upload.type, bytes: Array.from(new Uint8Array(await upload.arrayBuffer())) };
      body = { number: String(form.get("number")), caption: String(form.get("caption")), id: String(form.get("id")) };
    } else {
      body = JSON.parse(String(init.body));
    }
    // /send/button takes no id: Evolution Go generates one.
    const id = url.pathname === "/send/button" ? `3EB0${String(++generated).padStart(18, "0")}` : String(body.id);
    sends.push({ path: url.pathname, phone: body.number, text: body.text ?? body.description ?? body.caption ?? "", providerMessageId: id, ...(file ? { file } : {}) });
    return new Response(JSON.stringify({ data: { Info: { ID: id } } }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  };

  return {
    fetch,
    sends,
    presences,
    statusRequests,
    failPresence() {
      presenceFailure = true;
    },
    failNextSend(status: number, body: string) {
      nextFailure = { status, body };
    },
    /** WhatsApp logs the Número de envio out after `checks` more connection checks. */
    disconnectAfter(checks: number) {
      connectedChecksLeft = checks;
    },
    /** WhatsApp stays connected through assertConnection and showTyping, then drops on /send/*. */
    disconnectBeforeSend() {
      disconnectOnSend = true;
    },
  };
}

function createClock(start = new Date("2026-09-29T12:00:00Z")) {
  let current = start.getTime();
  return {
    now: () => new Date(current),
    advanceMinutes(minutes: number) {
      current += minutes * 60_000;
    },
    advanceSeconds(seconds: number) {
      current += seconds * 1_000;
    },
  };
}

// Notices carry an opt-out only in the tests that reach the button path, and
// in the one that pins the default off.
function setup({
  quickReplyButtons = false,
  noticesCarryOptOut = quickReplyButtons,
  random = () => 0,
  omitStatusJid = false,
}: { quickReplyButtons?: boolean; noticesCarryOptOut?: boolean; random?: () => number; omitStatusJid?: boolean } = {}) {
  const fake = createFakeEvolutionServer({ omitStatusJid });
  const clock = createClock();
  const evolution = new EvolutionAPI("http://evolution.test", "admin-key", fake.fetch);
  const executor = createCampaignExecutor({
    database: prisma,
    sender: createEvolutionMessageSender({ database: prisma, evolution: () => evolution, quickReplyButtons }),
    now: clock.now,
    noticesCarryOptOut,
    random,
  });
  return { executor, fake, clock };
}

const createdCampaignIds: string[] = [];
const blockedPhones: string[] = [];
const createdSenderNumberIds: string[] = [];

async function seedCampaign(
  overrides: CampaignOverrides = {},
  messages: {
    status?: MessageStatus;
    retryCount?: number;
    lastRetryAt?: Date | null;
    errorMessage?: string | null;
    messageId?: string | null;
    sendAttemptedAt?: Date | null;
    customData?: Prisma.InputJsonValue;
  }[] = [{}],
) {
  const campaign = await prisma.campaign.create({
    data: {
      name: "Executor test",
      senderNumberId: await ensureFixtureSenderNumber(prisma),
      senderPhone: "5511987654300",
      templateId: await ensureFixtureTemplateId(prisma),
      createdBy: FIXTURE_CREATED_BY,
      totalContacts: messages.length,
      ...overrides,
    },
  });
  createdCampaignIds.push(campaign.id);

  // Distinct createdAt values keep claim order deterministic.
  for (const [index, message] of messages.entries()) {
    await prisma.message.create({
      data: {
        campaignId: campaign.id,
        phone: `55119876543${String(index).padStart(2, "0")}`,
        renderedMessage: `Olá contato ${index}`,
        createdAt: new Date(Date.UTC(2026, 0, 1, 0, 0, index)),
        ...message,
      },
    });
  }

  return campaign;
}

async function claimOne(executor: ReturnType<typeof setup>["executor"], overrides: CampaignOverrides = {}) {
  const campaign = await seedCampaign(overrides);
  await executor.initializeCampaignExecution(campaign.id, "run-1");
  const claim = await executor.claimNextCampaignMessage(campaign.id, "run-1");
  if (claim.state !== "claimed") throw new Error(`expected a claim, got ${claim.state}`);
  return { campaign, messageId: claim.messageId };
}

async function messagesOf(campaignId: string) {
  return prisma.message.findMany({
    where: { campaignId },
    orderBy: { createdAt: "asc" },
  });
}

async function campaignOf(campaignId: string) {
  return prisma.campaign.findUniqueOrThrow({ where: { id: campaignId } });
}

async function connectAs(instanceName: string) {
  const instanceId = `instance-${randomUUID()}`;
  await prisma.senderNumber.upsert({
    where: { id: INSTITUTION_SENDER_ID },
    create: { id: INSTITUTION_SENDER_ID, active: true, providerAccountId: instanceId, phone: "5511987654300", credentials: { instanceName, instanceId, instanceToken: INSTANCE_TOKEN } },
    update: { active: true, providerAccountId: instanceId, phone: "5511987654300", credentials: { instanceName, instanceId, instanceToken: INSTANCE_TOKEN } },
  });
}

async function expectExecutionError(promise: Promise<unknown>, code: string, status: number) {
  const error = await promise.catch((caught: unknown) => caught);
  expect(error).toBeInstanceOf(CampaignExecutionError);
  expect(error).toMatchObject({ code, status });
}

beforeAll(async () => {
  await prisma.$connect();
});

afterEach(async () => {
  await prisma.blocklist.deleteMany({ where: { phone: { in: blockedPhones.splice(0) } } });
  await prisma.pendingMessageStatus.deleteMany({ where: { providerMessageId: { startsWith: "wamid.TEST" } } });
  await prisma.campaign.deleteMany({ where: { id: { in: createdCampaignIds.splice(0) } } });
  await prisma.senderNumber.deleteMany({ where: { id: { in: [INSTITUTION_SENDER_ID, ...createdSenderNumberIds.splice(0)] } } });
});

describe("Recipients who opt out during an Envio", () => {
  it("skips a newly blocklisted Recipient at claim time, sends the next one and completes without a failure", async () => {
    const { executor, fake } = setup();
    await connectAs("opt-out-test");
    const campaign = await seedCampaign({}, [{}, {}]);
    await executor.initializeCampaignExecution(campaign.id, "opt-out-run");
    const [first, second] = await messagesOf(campaign.id);
    await prisma.blocklist.create({ data: { phone: first.phone, reason: "Pediu para não receber" } });
    blockedPhones.push(first.phone);

    const claim = await executor.claimNextCampaignMessage(campaign.id, "opt-out-run");
    expect(claim).toMatchObject({ state: "claimed", messageId: second.id });
    await executor.sendClaimedCampaignMessage(second.id);
    expect(fake.sends.map((send) => send.phone)).toEqual([second.phone]);
    expect((await messagesOf(campaign.id))[0]).toMatchObject({ status: "SKIPPED", skipReason: "BLOCKLISTED", sentAt: null });
    expect(await executor.claimNextCampaignMessage(campaign.id, "opt-out-run")).toMatchObject({ state: "completed" });
    expect(await campaignOf(campaign.id)).toMatchObject({ sentCount: 1, failedCount: 0, skippedCount: 1, status: "COMPLETED" });
  });

  it("checks again when an opt-out arrives between claim and send, and makes repeated send attempts harmless", async () => {
    const { executor, fake } = setup();
    await connectAs("opt-out-test");
    const campaign = await seedCampaign();
    await executor.initializeCampaignExecution(campaign.id, "opt-out-run");
    const claim = await executor.claimNextCampaignMessage(campaign.id, "opt-out-run");
    if (claim.state !== "claimed") throw new Error("Expected a claim");
    const [message] = await messagesOf(campaign.id);
    await prisma.blocklist.create({ data: { phone: message.phone } });
    blockedPhones.push(message.phone);

    const attempts = await Promise.all([executor.sendClaimedCampaignMessage(message.id), executor.sendClaimedCampaignMessage(message.id)]);
    expect(attempts).toEqual([expect.objectContaining({ state: "skipped", reason: "blocklisted" }), expect.objectContaining({ state: "skipped", reason: "blocklisted" })]);
    expect(await executor.sendClaimedCampaignMessage(message.id)).toMatchObject({ state: "skipped" });
    expect(fake.sends).toEqual([]);
    expect(await campaignOf(campaign.id)).toMatchObject({ sentCount: 0, failedCount: 0, skippedCount: 1 });
    expect(await executor.claimNextCampaignMessage(campaign.id, "opt-out-run")).toMatchObject({ state: "completed" });
  });
});

afterAll(async () => {
  await prisma.$disconnect();
  await getPrisma().$disconnect();
});

describe("Blocklist checks on retries", () => {
  it("removes a failed opted-out Recipient from retries and failure totals", async () => {
    const { executor, fake } = setup();
    const campaign = await seedCampaign({ status: CampaignStatus.RUNNING, runId: "opt-out-run", autoRetry: true, failedCount: 1 }, [{ status: MessageStatus.FAILED, retryCount: 1 }]);
    const [message] = await messagesOf(campaign.id);
    await prisma.blocklist.create({ data: { phone: message.phone } });
    blockedPhones.push(message.phone);
    expect(await executor.claimNextCampaignMessage(campaign.id, "opt-out-run")).toMatchObject({ state: "completed" });
    expect(await campaignOf(campaign.id)).toMatchObject({ failedCount: 0, skippedCount: 1 });
    expect(fake.sends).toEqual([]);
  });

  it("skips blocked retryable failures before retry_delay and leaves non-retryable failures untouched", async () => {
    const { executor, clock } = setup();
    const now = clock.now();
    const campaign = await seedCampaign(
      { status: CampaignStatus.RUNNING, runId: "opt-out-retry-run", autoRetry: true, maxRetries: 3, retryDelay: 5, failedCount: 5 },
      [
        { status: MessageStatus.FAILED, retryCount: 1, lastRetryAt: now },
        { status: MessageStatus.FAILED, retryCount: 1, lastRetryAt: new Date(now.getTime() + 1_000) },
        { status: MessageStatus.FAILED, retryCount: 3, lastRetryAt: now },
        { status: MessageStatus.FAILED, retryCount: 1, lastRetryAt: now, sendAttemptedAt: now, messageId: null },
        { status: MessageStatus.FAILED, retryCount: 1, lastRetryAt: now },
      ],
    );
    const [blockedRetryable, unblockedRetryable, exhausted, unconfirmed, unreachable] = await messagesOf(campaign.id);
    await prisma.message.update({ where: { id: unreachable.id }, data: { recipientUnreachable: true } });

    const phonesToBlock = [blockedRetryable.phone, exhausted.phone, unconfirmed.phone, unreachable.phone];
    await prisma.blocklist.createMany({ data: phonesToBlock.map((phone) => ({ phone })) });
    blockedPhones.push(...phonesToBlock);

    const claim = await executor.claimNextCampaignMessage(campaign.id, "opt-out-retry-run");
    expect(claim).toMatchObject({ state: "waiting", reason: "retry_delay" });

    const updatedMessages = await messagesOf(campaign.id);
    expect(updatedMessages.find((m) => m.id === blockedRetryable.id)).toMatchObject({
      status: MessageStatus.SKIPPED,
      skipReason: "BLOCKLISTED",
    });
    expect(updatedMessages.find((m) => m.id === unblockedRetryable.id)?.status).toBe(MessageStatus.FAILED);
    expect(updatedMessages.find((m) => m.id === exhausted.id)?.status).toBe(MessageStatus.FAILED);
    expect(updatedMessages.find((m) => m.id === unconfirmed.id)?.status).toBe(MessageStatus.FAILED);
    expect(updatedMessages.find((m) => m.id === unreachable.id)?.status).toBe(MessageStatus.FAILED);
    expect(await campaignOf(campaign.id)).toMatchObject({ failedCount: 4, skippedCount: 1 });
  });
});

describe("Bounded per-candidate blocklist checks", () => {
  type ClaimQueryCounts = {
    messageFindManyCalls: number;
    messageFindFirstCalls: number;
    messageRowsRead: number;
    messageUpdateManyCalls: number;
    blocklistFindManyCalls: number;
    blocklistFindUniqueCalls: number;
    blocklistPhonesQueried: number;
  };

  function setupInstrumented() {
    const counts: ClaimQueryCounts = {
      messageFindManyCalls: 0,
      messageFindFirstCalls: 0,
      messageRowsRead: 0,
      messageUpdateManyCalls: 0,
      blocklistFindManyCalls: 0,
      blocklistFindUniqueCalls: 0,
      blocklistPhonesQueried: 0,
    };

    function wrapTx(tx: Record<string, unknown>) {
      return new Proxy(tx, {
        get(target, prop, receiver) {
          const value = Reflect.get(target, prop, receiver);
          if (prop === "message" && value && typeof value === "object") {
            return new Proxy(value, {
              get(msgTarget, msgProp, msgReceiver) {
                const fn = Reflect.get(msgTarget, msgProp, msgReceiver);
                if (typeof fn !== "function") return fn;
                if (msgProp === "findMany") {
                  return async (...args: unknown[]) => {
                    counts.messageFindManyCalls += 1;
                    const rows = (await fn.apply(msgTarget, args)) as unknown[];
                    counts.messageRowsRead += rows.length;
                    return rows;
                  };
                }
                if (msgProp === "findFirst") {
                  return async (...args: unknown[]) => {
                    counts.messageFindFirstCalls += 1;
                    const row = await fn.apply(msgTarget, args);
                    counts.messageRowsRead += row ? 1 : 0;
                    return row;
                  };
                }
                if (msgProp === "updateMany") {
                  return async (...args: unknown[]) => {
                    counts.messageUpdateManyCalls += 1;
                    return fn.apply(msgTarget, args);
                  };
                }
                return fn.bind(msgTarget);
              },
            });
          }
          if (prop === "blocklist" && value && typeof value === "object") {
            return new Proxy(value, {
              get(blTarget, blProp, blReceiver) {
                const fn = Reflect.get(blTarget, blProp, blReceiver);
                if (typeof fn !== "function") return fn;
                if (blProp === "findMany") {
                  return async (...args: unknown[]) => {
                    counts.blocklistFindManyCalls += 1;
                    const query = args[0] as { where?: { phone?: { in?: string[] } } } | undefined;
                    counts.blocklistPhonesQueried += query?.where?.phone?.in?.length ?? 0;
                    return fn.apply(blTarget, args);
                  };
                }
                if (blProp === "findUnique") {
                  return async (...args: unknown[]) => {
                    counts.blocklistFindUniqueCalls += 1;
                    counts.blocklistPhonesQueried += 1;
                    return fn.apply(blTarget, args);
                  };
                }
                return fn.bind(blTarget);
              },
            });
          }
          return typeof value === "function" ? value.bind(target) : value;
        },
      });
    }

    const database: CampaignExecutorDatabase = {
      campaign: prisma.campaign,
      message: prisma.message,
      template: prisma.template,
      $transaction: ((fnOrArray: unknown, options?: unknown) => {
        if (typeof fnOrArray === "function") {
          return prisma.$transaction(
            (tx) => fnOrArray(wrapTx(tx as unknown as Record<string, unknown>)),
            options as never,
          );
        }
        return prisma.$transaction(fnOrArray as never, options as never);
      }) as PrismaClient["$transaction"],
    };

    const fake = createFakeEvolutionServer();
    const clock = createClock();
    const evolution = new EvolutionAPI("http://evolution.test", "admin-key", fake.fetch);
    const executor = createCampaignExecutor({
      database,
      sender: createEvolutionMessageSender({ database: prisma, evolution: () => evolution, quickReplyButtons: false }),
      now: clock.now,
      noticesCarryOptOut: false,
      random: () => 0,
    });

    function resetCounts() {
      counts.messageFindManyCalls = 0;
      counts.messageFindFirstCalls = 0;
      counts.messageRowsRead = 0;
      counts.messageUpdateManyCalls = 0;
      counts.blocklistFindManyCalls = 0;
      counts.blocklistFindUniqueCalls = 0;
      counts.blocklistPhonesQueried = 0;
    }

    return { executor, clock, counts, resetCounts };
  }

  it("reads a bounded constant number of rows per claim on a 200-recipient campaign", async () => {
    const { executor, clock, counts, resetCounts } = setupInstrumented();
    const senderNumberId = await ensureFixtureSenderNumber(prisma);
    const templateId = await ensureFixtureTemplateId(prisma);
    const total = 200;
    const campaign = await prisma.campaign.create({
      data: {
        name: "Bounded scan regression",
        senderNumberId,
        senderPhone: "5511987654300",
        templateId,
        createdBy: FIXTURE_CREATED_BY,
        totalContacts: total,
      },
    });
    createdCampaignIds.push(campaign.id);

    await prisma.message.createMany({
      data: Array.from({ length: total }, (_, index) => ({
        campaignId: campaign.id,
        phone: `5511955${String(index).padStart(6, "0")}`,
        renderedMessage: `Olá ${index}`,
        createdAt: new Date(Date.UTC(2026, 0, 1, 0, 0, 0) + index * 1_000),
      })),
    });

    await executor.initializeCampaignExecution(campaign.id, "bounded-run");

    for (let step = 0; step < 5; step += 1) {
      resetCounts();
      const claim = await executor.claimNextCampaignMessage(campaign.id, "bounded-run");
      expect(claim.state).toBe("claimed");
      expect(counts.messageRowsRead).toBe(1);
      expect(counts.messageFindManyCalls).toBe(1);
      expect(counts.messageFindFirstCalls).toBe(0);
      expect(counts.blocklistPhonesQueried).toBe(1);
      expect(counts.blocklistFindManyCalls).toBe(0);
      expect(counts.blocklistFindUniqueCalls).toBe(1);

      // A waiting tick during sender_pacing also avoids scanning the rest of the campaign.
      resetCounts();
      const waiting = await executor.claimNextCampaignMessage(campaign.id, "bounded-run");
      expect(waiting).toMatchObject({ state: "waiting", reason: "sender_pacing" });
      expect(counts.messageRowsRead).toBe(1);
      expect(counts.blocklistPhonesQueried).toBe(1);

      clock.advanceSeconds(60);
    }
  });

  it("skips a consecutive blocked head in one tick with deduplicated blocklist queries and batched updates", async () => {
    const { executor, counts, resetCounts } = setupInstrumented();
    const senderNumberId = await ensureFixtureSenderNumber(prisma);
    const templateId = await ensureFixtureTemplateId(prisma);
    const blockedCount = 65;
    const campaign = await prisma.campaign.create({
      data: {
        name: "Batched skip regression",
        senderNumberId,
        senderPhone: "5511987654300",
        templateId,
        createdBy: FIXTURE_CREATED_BY,
        totalContacts: blockedCount + 1,
      },
    });
    createdCampaignIds.push(campaign.id);

    const distinctBlockedPhones = Array.from({ length: 10 }, (_, i) => `55119660000${String(i).padStart(2, "0")}`);
    await prisma.blocklist.createMany({
      data: distinctBlockedPhones.map((phone) => ({ phone, reason: "opt-out" })),
    });
    blockedPhones.push(...distinctBlockedPhones);

    const unblockedPhone = "5511966999999";
    await prisma.message.createMany({
      data: [
        ...Array.from({ length: blockedCount }, (_, index) => ({
          campaignId: campaign.id,
          phone: distinctBlockedPhones[index % distinctBlockedPhones.length],
          renderedMessage: `Bloqueado ${index}`,
          createdAt: new Date(Date.UTC(2026, 0, 1, 0, 0, 0) + index * 1_000),
        })),
        {
          campaignId: campaign.id,
          phone: unblockedPhone,
          renderedMessage: "Permitido",
          createdAt: new Date(Date.UTC(2026, 0, 1, 0, 0, 0) + blockedCount * 1_000),
        },
      ],
    });

    await executor.initializeCampaignExecution(campaign.id, "batch-skip-run");
    resetCounts();

    const claim = await executor.claimNextCampaignMessage(campaign.id, "batch-skip-run");
    const allMessages = await messagesOf(campaign.id);
    const unblockedMessage = allMessages[blockedCount];

    expect(claim).toEqual({
      state: "claimed",
      campaignId: campaign.id,
      messageId: unblockedMessage.id,
    });
    expect(await campaignOf(campaign.id)).toMatchObject({ skippedCount: blockedCount, failedCount: 0 });
    expect(allMessages.slice(0, blockedCount).every((m) => m.status === MessageStatus.SKIPPED && m.skipReason === "BLOCKLISTED")).toBe(true);

    // 1 phone for take:1, <=10 unique phones for batch 1 (50 rows), <=11 unique phones for batch 2 (14 blocked + 1 unblocked)
    expect(counts.blocklistPhonesQueried).toBeLessThanOrEqual(22);
    // 3 batched skip updateMany calls (1 + 50 + 14) + 1 claim updateMany call
    expect(counts.messageUpdateManyCalls).toBe(4);
  });
});

describe("Acompanhamento through the real webhook and database", () => {
  it("keeps delivery as progress and accepts late, repeated, out-of-order receipts after completion", async () => {
    const { executor } = setup();
    await connectAs("tracking-test");
    const connection = await prisma.senderNumber.findUniqueOrThrow({ where: { id: INSTITUTION_SENDER_ID } });
    const campaign = await seedCampaign();
    await executor.initializeCampaignExecution(campaign.id, "tracking-run");
    const [message] = await messagesOf(campaign.id);
    await executor.claimNextCampaignMessage(campaign.id, "tracking-run");
    const sent = await executor.sendClaimedCampaignMessage(message.id);
    await executor.claimNextCampaignMessage(campaign.id, "tracking-run");
    const snapshot = async () => (await readEnvio(new NextRequest(`http://localhost/api/campaigns/${campaign.id}?includeMessages=true`), { params: Promise.resolve({ id: campaign.id }) })).json();
    expect((await snapshot()).data.progress.percent).toBe(0);
    const previousSecret = process.env.EVOLUTION_WEBHOOK_SECRET;
    process.env.EVOLUTION_WEBHOOK_SECRET = "integration-only-secret";
    try {
      // Captured Evolution Go Receipt shape, as documented in evolution-webhook.test.ts.
      for (const [state, expectedStatus, expectedRead] of [["Delivered", "DELIVERED", 0], ["Read", "READ", 1], ["Delivered", "READ", 1], ["Read", "READ", 1]] as const) {
        const response = await receiveWebhook(new Request("http://localhost/api/webhooks/evolution", {
          method: "POST", headers: { "Content-Type": "application/json", "x-evolution-webhook-secret": "integration-only-secret" },
          body: JSON.stringify({ event: "Receipt", state, instanceId: connection.providerAccountId, data: { Chat: `${message.phone}@s.whatsapp.net`, Sender: "5511000000000:1@s.whatsapp.net", IsFromMe: false, MessageIDs: [sent.providerMessageId], Timestamp: "2026-10-01T00:00:00Z", Type: state.toLowerCase() } }),
        }));
        expect(response.status).toBe(200);
        const result = (await snapshot()).data;
        expect(result).toMatchObject({ status: "COMPLETED", sentCount: 1, deliveredCount: 1, readCount: expectedRead, progress: { percent: 100 } });
        expect(result.messages[0].status).toBe(expectedStatus);
      }
    } finally {
      if (previousSecret === undefined) delete process.env.EVOLUTION_WEBHOOK_SECRET;
      else process.env.EVOLUTION_WEBHOOK_SECRET = previousSecret;
    }
  });
});

describe("initializing a campaign run", () => {
  it.each([CampaignStatus.DRAFT, CampaignStatus.PAUSED, CampaignStatus.FAILED])(
    "starts from %s",
    async (status) => {
      const { executor } = setup();
      const campaign = await seedCampaign({ status }, [{}, {}]);

      const result = await executor.initializeCampaignExecution(campaign.id, "run-1");

      expect(result).toMatchObject({
        campaignId: campaign.id,
        status: CampaignStatus.RUNNING,
        pendingCount: 2,
      });
      const stored = await campaignOf(campaign.id);
      expect(stored.status).toBe(CampaignStatus.RUNNING);
      expect(stored.runId).toBe("run-1");
      expect(stored.startedAt).not.toBeNull();
      expect(stored.completedAt).toBeNull();
    },
  );

  it.each([
    CampaignStatus.PENDING,
    CampaignStatus.RUNNING,
    CampaignStatus.COMPLETED,
    CampaignStatus.CANCELLED,
  ])("refuses to start from %s", async (status) => {
    const { executor } = setup();
    const campaign = await seedCampaign({ status, runId: "previous-run" });

    await expectExecutionError(
      executor.initializeCampaignExecution(campaign.id, "run-2"),
      "invalid_campaign_state",
      409,
    );
    const stored = await campaignOf(campaign.id);
    expect(stored.status).toBe(status);
    expect(stored.runId).toBe("previous-run");
  });

  it("refuses an unknown campaign", async () => {
    const { executor } = setup();

    await expectExecutionError(
      executor.initializeCampaignExecution(randomUUID(), "run-1"),
      "campaign_not_found",
      404,
    );
  });

  it("refuses a campaign with nothing left to send", async () => {
    const { executor } = setup();
    const campaign = await seedCampaign({}, [{ status: MessageStatus.SENT }]);

    await expectExecutionError(
      executor.initializeCampaignExecution(campaign.id, "run-1"),
      "no_pending_messages",
      409,
    );
  });

  it("resumes a PAUSED campaign with nothing PENDING, so its run can finish it", async () => {
    // Found by the Envio model: the last Message went out, the step that would have
    // completed the Envio was lost, and the Operator paused it. Refusing Continuar
    // would leave it PAUSED forever.
    const { executor } = setup();
    await connectAs(INSTANCE_NAME);
    const campaign = await seedCampaign({ status: CampaignStatus.PAUSED, sentCount: 1 }, [{ status: MessageStatus.SENT, messageId: "3EB0SENT" }]);

    await executor.initializeCampaignExecution(campaign.id, "run-1");
    expect((await campaignOf(campaign.id)).status).toBe(CampaignStatus.RUNNING);

    await expect(executor.claimNextCampaignMessage(campaign.id, "run-1")).resolves.toMatchObject({ state: "completed" });
    expect((await campaignOf(campaign.id)).status).toBe(CampaignStatus.COMPLETED);
  });

  it("resumes a PAUSED campaign whose only Messages left are failures it retries", async () => {
    const { executor, fake } = setup();
    await connectAs(INSTANCE_NAME);
    const campaign = await seedCampaign(
      { status: CampaignStatus.PAUSED, autoRetry: true, maxRetries: 3, retryDelay: 0, failedCount: 1 },
      [{ status: MessageStatus.FAILED, retryCount: 1, lastRetryAt: new Date("2026-09-29T11:00:00Z"), errorMessage: "boom" }],
    );

    await executor.initializeCampaignExecution(campaign.id, "run-1");
    const claim = await executor.claimNextCampaignMessage(campaign.id, "run-1");
    if (claim.state !== "claimed") throw new Error(`expected a claim, got ${claim.state}`);
    await executor.sendClaimedCampaignMessage(claim.messageId);

    expect(fake.sends).toHaveLength(1);
    expect(await campaignOf(campaign.id)).toMatchObject({ sentCount: 1, failedCount: 0 });
  });

  it("resets failed messages and the failed counter when restarting a FAILED campaign", async () => {
    const { executor } = setup();
    const campaign = await seedCampaign({ status: CampaignStatus.FAILED, failedCount: 1, sentCount: 1 }, [
      { status: MessageStatus.SENT, messageId: "3EB0SENT" },
      {
        status: MessageStatus.FAILED,
        retryCount: 3,
        lastRetryAt: new Date(),
        errorMessage: "boom",
        messageId: "3EB0FAILED",
      },
    ]);

    const result = await executor.initializeCampaignExecution(campaign.id, "run-1");

    expect(result.pendingCount).toBe(1);
    const [sent, reset] = await messagesOf(campaign.id);
    expect(sent.status).toBe(MessageStatus.SENT);
    expect(reset).toMatchObject({
      status: MessageStatus.PENDING,
      retryCount: 0,
      lastRetryAt: null,
      errorMessage: null,
      messageId: null,
    });
    const stored = await campaignOf(campaign.id);
    expect(stored.failedCount).toBe(0);
    expect(stored.sentCount).toBe(1);
  });

  it("keeps failed messages as they are when resuming a PAUSED campaign", async () => {
    const { executor } = setup();
    const campaign = await seedCampaign({ status: CampaignStatus.PAUSED, failedCount: 1 }, [
      {},
      { status: MessageStatus.FAILED, retryCount: 1, errorMessage: "boom" },
    ]);

    await executor.initializeCampaignExecution(campaign.id, "run-1");

    const [, failed] = await messagesOf(campaign.id);
    expect(failed).toMatchObject({ status: MessageStatus.FAILED, retryCount: 1 });
    expect((await campaignOf(campaign.id)).failedCount).toBe(1);
  });

  it("returns messages left QUEUED by an interrupted run to PENDING", async () => {
    const { executor } = setup();
    const campaign = await seedCampaign({ status: CampaignStatus.PAUSED }, [
      { status: MessageStatus.QUEUED },
      {},
    ]);

    const result = await executor.initializeCampaignExecution(campaign.id, "run-1");

    expect(result.pendingCount).toBe(2);
    expect((await messagesOf(campaign.id)).map((message) => message.status)).toEqual([
      MessageStatus.PENDING,
      MessageStatus.PENDING,
    ]);
  });
});

describe("claiming the next message", () => {
  it("claims the oldest pending message", async () => {
    const { executor } = setup();
    const campaign = await seedCampaign({}, [{}, {}]);
    await executor.initializeCampaignExecution(campaign.id, "run-1");
    const [first] = await messagesOf(campaign.id);

    const claim = await executor.claimNextCampaignMessage(campaign.id, "run-1");

    expect(claim).toEqual({
      state: "claimed",
      campaignId: campaign.id,
      messageId: first.id,
    });
  });

  it.each([
    [CampaignStatus.PAUSED, "paused"],
    [CampaignStatus.CANCELLED, "cancelled"],
    [CampaignStatus.COMPLETED, "completed"],
    [CampaignStatus.FAILED, "stopped"],
    [CampaignStatus.DRAFT, "stopped"],
  ] as const)("reports %s as %s", async (status, state) => {
    const { executor } = setup();
    const campaign = await seedCampaign({ status, runId: "run-1" });

    const claim = await executor.claimNextCampaignMessage(campaign.id, "run-1");

    expect(claim).toEqual({ state, campaignId: campaign.id });
  });

  it("stops a run whose runId has been superseded", async () => {
    const { executor } = setup();
    const campaign = await seedCampaign({ status: CampaignStatus.PAUSED });
    await executor.initializeCampaignExecution(campaign.id, "run-old");
    await prisma.campaign.update({
      where: { id: campaign.id },
      data: { status: CampaignStatus.PAUSED },
    });
    await executor.initializeCampaignExecution(campaign.id, "run-new");

    const stale = await executor.claimNextCampaignMessage(campaign.id, "run-old");
    const current = await executor.claimNextCampaignMessage(campaign.id, "run-new");

    expect(stale).toEqual({ state: "stopped", campaignId: campaign.id });
    expect(current.state).toBe("claimed");
  });

  it("waits while a claimed message is still in flight", async () => {
    const { executor } = setup();
    const campaign = await seedCampaign();
    await executor.initializeCampaignExecution(campaign.id, "run-1");
    await executor.claimNextCampaignMessage(campaign.id, "run-1");

    const claim = await executor.claimNextCampaignMessage(campaign.id, "run-1");

    expect(claim).toEqual({
      state: "waiting",
      campaignId: campaign.id,
      waitSeconds: 1,
      reason: "in_flight",
    });
  });

  it("completes the campaign once nothing is pending or in flight", async () => {
    const { executor, clock } = setup();
    const campaign = await seedCampaign({}, [{}, { status: MessageStatus.SENT }]);
    await executor.initializeCampaignExecution(campaign.id, "run-1");
    const claim = await executor.claimNextCampaignMessage(campaign.id, "run-1");
    await connectAs(INSTANCE_NAME);
    if (claim.state !== "claimed") throw new Error(`expected a claim, got ${claim.state}`);
    await executor.sendClaimedCampaignMessage(claim.messageId);

    const final = await executor.claimNextCampaignMessage(campaign.id, "run-1");

    expect(final).toEqual({ state: "completed", campaignId: campaign.id });
    const stored = await campaignOf(campaign.id);
    expect(stored.status).toBe(CampaignStatus.COMPLETED);
    expect(stored.completedAt).toEqual(clock.now());
  });

  it("lets exactly one of two concurrent claimers take the last pending message", async () => {
    const { executor } = setup();
    const campaign = await seedCampaign();
    await executor.initializeCampaignExecution(campaign.id, "run-1");

    const claims = await Promise.all([
      executor.claimNextCampaignMessage(campaign.id, "run-1"),
      executor.claimNextCampaignMessage(campaign.id, "run-1"),
    ]);

    expect(claims.map((claim) => claim.state).sort()).toEqual(["claimed", "waiting"]);
    expect(claims.find((claim) => claim.state === "waiting")).toMatchObject({
      reason: "in_flight",
    });
  });

  it("lets only one of several concurrent claimers send through the Número de envio; the rest wait out the gap", async () => {
    const { executor } = setup();
    const campaign = await seedCampaign({}, [{}, {}, {}]);
    await executor.initializeCampaignExecution(campaign.id, "run-1");

    const claims = await Promise.all(
      [1, 2, 3].map(() => executor.claimNextCampaignMessage(campaign.id, "run-1")),
    );

    expect(claims.filter((claim) => claim.state === "claimed")).toHaveLength(1);
    expect(claims.filter((claim) => claim.state === "waiting")).toEqual([
      { state: "waiting", campaignId: campaign.id, waitSeconds: 20, reason: "sender_pacing" },
      { state: "waiting", campaignId: campaign.id, waitSeconds: 20, reason: "sender_pacing" },
    ]);
  });

  describe("pacing the Número de envio across Envios", () => {
    it("makes a second Envio on the same number wait out the gap after the first one's send", async () => {
      const { executor } = setup();
      await connectAs(INSTANCE_NAME);
      const first = await claimOne(executor);
      await executor.sendClaimedCampaignMessage(first.messageId);
      const second = await seedCampaign();
      await executor.initializeCampaignExecution(second.id, "run-1");

      const claim = await executor.claimNextCampaignMessage(second.id, "run-1");

      expect(claim).toEqual({
        state: "waiting",
        campaignId: second.id,
        waitSeconds: 20,
        reason: "sender_pacing",
      });
    });

    it.each([
      ["the minimum", () => 0, 20],
      ["the maximum", () => 0.999999, 40],
    ])("reserves a random gap within the provider's range: %s", async (_label, random, expected) => {
      const { executor } = setup({ random });
      await connectAs(INSTANCE_NAME);
      const first = await claimOne(executor);
      await executor.sendClaimedCampaignMessage(first.messageId);
      const second = await seedCampaign();
      await executor.initializeCampaignExecution(second.id, "run-1");

      const claim = await executor.claimNextCampaignMessage(second.id, "run-1");

      expect(claim).toEqual({ state: "waiting", campaignId: second.id, waitSeconds: expected, reason: "sender_pacing" });
    });

    it("shows digitando… before the send, scaled by the message length, and reports nothing when it works", async () => {
      const { executor, fake } = setup();
      await connectAs(INSTANCE_NAME);
      const { messageId } = await claimOne(executor);
      const onTypingFailed = vi.fn();

      const result = await executor.sendClaimedCampaignMessage(messageId, { onTypingFailed });

      expect(result).toMatchObject({ state: "sent" });
      expect(onTypingFailed).not.toHaveBeenCalled();
      expect(fake.presences).toEqual([{ phone: expect.any(String), state: "composing", delay: 2000 }]);
      expect(fake.sends).toHaveLength(1);
    });

    it("still sends the Message when the presence call fails, and reports why", async () => {
      const { executor, fake } = setup();
      await connectAs(INSTANCE_NAME);
      const { messageId } = await claimOne(executor);
      fake.failPresence();

      const onTypingFailed = vi.fn();

      const result = await executor.sendClaimedCampaignMessage(messageId, { onTypingFailed });

      expect(result).toMatchObject({ state: "sent" });
      expect(onTypingFailed).toHaveBeenCalledWith(expect.stringContaining("chat presence failed"));
      expect(fake.sends).toHaveLength(1);
      expect((await prisma.message.findUniqueOrThrow({ where: { id: messageId } })).status).toBe(MessageStatus.SENT);
    });

    it("reports the presence failure even when the send then fails", async () => {
      const { executor, fake } = setup();
      await connectAs(INSTANCE_NAME);
      const { messageId } = await claimOne(executor);
      fake.failPresence();
      fake.failNextSend(500, "send exploded");
      const onTypingFailed = vi.fn();

      await expect(executor.sendClaimedCampaignMessage(messageId, { onTypingFailed })).rejects.toThrow();

      expect(onTypingFailed).toHaveBeenCalledWith(expect.stringContaining("chat presence failed"));
      expect((await prisma.message.findUniqueOrThrow({ where: { id: messageId } })).status).toBe(MessageStatus.FAILED);
    });

    it("sends the Message even when the typing-failure report itself throws", async () => {
      const { executor, fake } = setup();
      await connectAs(INSTANCE_NAME);
      const { messageId } = await claimOne(executor);
      fake.failPresence();

      const result = await executor.sendClaimedCampaignMessage(messageId, {
        onTypingFailed: async () => {
          throw new Error("observer down");
        },
      });

      expect(result).toMatchObject({ state: "sent" });
      expect(fake.sends).toHaveLength(1);
    });

    it("does not show digitando… on a retry that already has a provider message id", async () => {
      const { executor, fake } = setup();
      await connectAs(INSTANCE_NAME);
      const { messageId } = await claimOne(executor);
      await prisma.message.update({ where: { id: messageId }, data: { messageId: PERSISTED_ID, sendAttemptedAt: new Date() } });

      await executor.sendClaimedCampaignMessage(messageId);

      expect(fake.presences).toEqual([]);
      expect(fake.sends).toHaveLength(1);
    });

    it("lets the second Envio claim once the gap has passed", async () => {
      const { executor, clock } = setup();
      await connectAs(INSTANCE_NAME);
      const first = await claimOne(executor);
      await executor.sendClaimedCampaignMessage(first.messageId);
      const second = await seedCampaign();
      await executor.initializeCampaignExecution(second.id, "run-1");
      clock.advanceSeconds(20);

      const claim = await executor.claimNextCampaignMessage(second.id, "run-1");

      expect(claim).toMatchObject({ state: "claimed", campaignId: second.id });
    });

    it("does not hold back an Envio on a different number", async () => {
      const { executor } = setup();
      await connectAs(INSTANCE_NAME);
      const first = await claimOne(executor);
      await executor.sendClaimedCampaignMessage(first.messageId);
      const otherNumber = await prisma.senderNumber.create({ data: { phone: "5511987654399" } });
      createdSenderNumberIds.push(otherNumber.id);
      const second = await seedCampaign({ senderNumberId: otherNumber.id, senderPhone: otherNumber.phone });
      await executor.initializeCampaignExecution(second.id, "run-1");

      const claim = await executor.claimNextCampaignMessage(second.id, "run-1");

      expect(claim).toMatchObject({ state: "claimed", campaignId: second.id });
    });
  });

  describe("retrying failed messages", () => {
    async function seedFailedRun(overrides: CampaignOverrides, retryCount: number) {
      const campaign = await seedCampaign(
        { status: CampaignStatus.PAUSED, autoRetry: true, maxRetries: 3, retryDelay: 5, failedCount: 1, ...overrides },
        [{ status: MessageStatus.FAILED, retryCount, lastRetryAt: new Date("2026-09-29T12:00:00Z"), errorMessage: "boom" }],
      );
      return campaign;
    }

    it("waits out the retry delay before retrying", async () => {
      const { executor, clock } = setup();
      const campaign = await seedFailedRun({}, 1);
      await prisma.message.create({
        data: { campaignId: campaign.id, phone: "5511987650000" },
      });
      await executor.initializeCampaignExecution(campaign.id, "run-1");
      await prisma.message.deleteMany({
        where: { campaignId: campaign.id, status: MessageStatus.PENDING },
      });
      clock.advanceMinutes(2);

      const claim = await executor.claimNextCampaignMessage(campaign.id, "run-1");

      expect(claim).toEqual({
        state: "waiting",
        campaignId: campaign.id,
        waitSeconds: 180,
        reason: "retry_delay",
      });
      expect((await campaignOf(campaign.id)).failedCount).toBe(1);
    });

    it("retries once the delay has passed and takes it out of the failed count", async () => {
      const { executor, clock } = setup();
      const campaign = await seedFailedRun({}, 1);
      await prisma.message.create({
        data: { campaignId: campaign.id, phone: "5511987650000", status: MessageStatus.SENT },
      });
      // Resume needs something pending; send it out of band so only the retry remains.
      const pending = await prisma.message.create({
        data: { campaignId: campaign.id, phone: "5511987650001" },
      });
      await executor.initializeCampaignExecution(campaign.id, "run-1");
      await prisma.message.update({
        where: { id: pending.id },
        data: { status: MessageStatus.SENT },
      });
      const [failed] = await prisma.message.findMany({
        where: { campaignId: campaign.id, status: MessageStatus.FAILED },
      });
      clock.advanceMinutes(5);

      const claim = await executor.claimNextCampaignMessage(campaign.id, "run-1");

      expect(claim).toMatchObject({ state: "claimed", messageId: failed.id });
      expect((await campaignOf(campaign.id)).failedCount).toBe(0);
    });

    it("waits out the Número de envio's gap before a retry, leaving the failed Message as it is", async () => {
      const { executor, clock } = setup();
      await connectAs(INSTANCE_NAME);
      const campaign = await seedFailedRun({}, 1);
      const pending = await prisma.message.create({
        data: { campaignId: campaign.id, phone: "5511987650001" },
      });
      await executor.initializeCampaignExecution(campaign.id, "run-1");
      await prisma.message.update({ where: { id: pending.id }, data: { status: MessageStatus.SENT } });
      clock.advanceMinutes(5);
      const other = await claimOne(executor);
      await executor.sendClaimedCampaignMessage(other.messageId);

      const claim = await executor.claimNextCampaignMessage(campaign.id, "run-1");

      expect(claim).toEqual({ state: "waiting", campaignId: campaign.id, waitSeconds: 20, reason: "sender_pacing" });
      expect((await campaignOf(campaign.id)).failedCount).toBe(1);
      expect((await messagesOf(campaign.id)).map((message) => message.status)).toContain(MessageStatus.FAILED);
    });

    it("does not retry a message that has used up its retries", async () => {
      const { executor, clock } = setup();
      const campaign = await seedFailedRun({}, 3);
      const pending = await prisma.message.create({
        data: { campaignId: campaign.id, phone: "5511987650001" },
      });
      await executor.initializeCampaignExecution(campaign.id, "run-1");
      await prisma.message.update({
        where: { id: pending.id },
        data: { status: MessageStatus.SENT },
      });
      clock.advanceMinutes(60);

      const claim = await executor.claimNextCampaignMessage(campaign.id, "run-1");

      expect(claim).toEqual({ state: "completed", campaignId: campaign.id });
      expect((await campaignOf(campaign.id)).failedCount).toBe(1);
    });

    it("does not retry when auto-retry is off", async () => {
      const { executor, clock } = setup();
      const campaign = await seedFailedRun({ autoRetry: false }, 1);
      const pending = await prisma.message.create({
        data: { campaignId: campaign.id, phone: "5511987650001" },
      });
      await executor.initializeCampaignExecution(campaign.id, "run-1");
      await prisma.message.update({
        where: { id: pending.id },
        data: { status: MessageStatus.SENT },
      });
      clock.advanceMinutes(60);

      const claim = await executor.claimNextCampaignMessage(campaign.id, "run-1");

      expect(claim).toEqual({ state: "completed", campaignId: campaign.id });
    });

    it("lets exactly one of two concurrent claimers take a retry", async () => {
      const { executor, clock } = setup();
      const campaign = await seedFailedRun({}, 1);
      const pending = await prisma.message.create({
        data: { campaignId: campaign.id, phone: "5511987650001" },
      });
      await executor.initializeCampaignExecution(campaign.id, "run-1");
      await prisma.message.update({
        where: { id: pending.id },
        data: { status: MessageStatus.SENT },
      });
      clock.advanceMinutes(5);

      const claims = await Promise.all([
        executor.claimNextCampaignMessage(campaign.id, "run-1"),
        executor.claimNextCampaignMessage(campaign.id, "run-1"),
      ]);

      expect(claims.map((claim) => claim.state).sort()).toEqual(["claimed", "waiting"]);
      expect((await campaignOf(campaign.id)).failedCount).toBe(0);
    });
  });
});

describe("sending a claimed message", () => {
  it("sends the notice without the opt-out while NOTICES_CARRY_OPT_OUT is off", async () => {
    const { executor, fake } = setup({ quickReplyButtons: true, noticesCarryOptOut: NOTICES_CARRY_OPT_OUT });
    await connectAs(INSTANCE_NAME);
    const { messageId } = await claimOne(executor);

    expect(await executor.sendClaimedCampaignMessage(messageId)).toMatchObject({ state: "sent" });
    expect(fake.sends).toMatchObject([{ path: "/send/text", text: "Olá contato 0" }]);
  });

  it("sends through the Connection and records it as sent exactly once", async () => {
    const { executor, fake, clock } = setup();
    await connectAs(INSTANCE_NAME);
    const { campaign, messageId } = await claimOne(executor);

    const result = await executor.sendClaimedCampaignMessage(messageId);

    expect(result.state).toBe("sent");
    expect(fake.sends).toHaveLength(1);
    expect(fake.sends[0]).toMatchObject({ path: "/send/text", phone: "5511987654300", text: "Olá contato 0" });
    const [message] = await messagesOf(campaign.id);
    expect(message).toMatchObject({
      status: MessageStatus.SENT,
      messageId: fake.sends[0].providerMessageId,
      sentAt: clock.now(),
    });
    expect((await campaignOf(campaign.id)).sentCount).toBe(1);
  });

  it("does not send an already-sent message twice", async () => {
    const { executor, fake } = setup();
    await connectAs(INSTANCE_NAME);
    const { campaign, messageId } = await claimOne(executor);
    await executor.sendClaimedCampaignMessage(messageId);

    const again = await executor.sendClaimedCampaignMessage(messageId);

    expect(again).toMatchObject({ state: "already_sent", messageId });
    expect(fake.sends).toHaveLength(1);
    expect((await campaignOf(campaign.id)).sentCount).toBe(1);
  });

  it("reuses the provider id persisted by an interrupted attempt", async () => {
    const { executor, fake } = setup();
    await connectAs(INSTANCE_NAME);
    const { messageId } = await claimOne(executor);
    await prisma.message.update({ where: { id: messageId }, data: { messageId: PERSISTED_ID } });

    const result = await executor.sendClaimedCampaignMessage(messageId);

    expect(result).toMatchObject({ state: "sent", providerMessageId: PERSISTED_ID });
    expect(fake.sends.map((send) => send.providerMessageId)).toEqual([PERSISTED_ID]);
  });

  it.each([CampaignStatus.PAUSED, CampaignStatus.CANCELLED])(
    "releases the claim without sending when the campaign is %s",
    async (status) => {
      const { executor, fake } = setup();
      await connectAs(INSTANCE_NAME);
      const { campaign, messageId } = await claimOne(executor);
      await prisma.campaign.update({ where: { id: campaign.id }, data: { status } });

      const result = await executor.sendClaimedCampaignMessage(messageId);

      expect(result).toMatchObject({
        state: "skipped",
        reason: `campaign_${status.toLowerCase()}`,
      });
      expect(fake.sends).toHaveLength(0);
      const [message] = await messagesOf(campaign.id);
      expect(message.status).toBe(MessageStatus.PENDING);
    },
  );

  it("refuses to send when the Connection is gone after the claim", async () => {
    const { executor, fake } = setup();
    await connectAs(INSTANCE_NAME);
    const { campaign, messageId } = await claimOne(executor);
    await prisma.senderNumber.deleteMany({ where: { id: INSTITUTION_SENDER_ID } });

    await expectExecutionError(
      executor.sendClaimedCampaignMessage(messageId),
      "sender_disconnected",
      409,
    );
    expect(fake.sends).toHaveLength(0);
    const stored = await campaignOf(campaign.id);
    expect(stored.sentCount).toBe(0);
    expect(stored.failedCount).toBe(0);
  });

  it("refuses to send when there is no Connection", async () => {
    const { executor, fake } = setup();
    const { messageId } = await claimOne(executor);
    await prisma.senderNumber.deleteMany({ where: { id: INSTITUTION_SENDER_ID } });

    await expectExecutionError(
      executor.sendClaimedCampaignMessage(messageId),
      "sender_disconnected",
      409,
    );
    expect(fake.sends).toHaveLength(0);
  });

  it("refuses to send when WhatsApp logged the Número de envio out", async () => {
    const { executor, fake } = setup();
    await connectAs(INSTANCE_NAME);
    const { campaign, messageId } = await claimOne(executor);
    fake.disconnectAfter(0);

    await expectExecutionError(executor.sendClaimedCampaignMessage(messageId), "sender_disconnected", 409);
    expect(fake.sends).toHaveLength(0);
    expect(await campaignOf(campaign.id)).toMatchObject({ sentCount: 0, failedCount: 0 });
  });

  it("puts the Message back, uncounted, when the number disconnects during the send", async () => {
    const { executor, fake } = setup();
    await connectAs(INSTANCE_NAME);
    const { campaign, messageId } = await claimOne(executor);
    // The check before the send passes; WhatsApp drops the session before the send itself.
    fake.disconnectAfter(1);

    await expectExecutionError(executor.sendClaimedCampaignMessage(messageId), "sender_disconnected", 409);

    expect(fake.sends).toHaveLength(0);
    const [message] = await messagesOf(campaign.id);
    // PENDING, not FAILED: nothing went out and the Recipient did nothing wrong, so
    // Continuar sends it whether or not the Envio retries failures.
    expect(message).toMatchObject({ status: MessageStatus.PENDING, retryCount: 0, errorMessage: null, sendAttemptedAt: null });
    expect(await campaignOf(campaign.id)).toMatchObject({ sentCount: 0, failedCount: 0 });
  });

  it("puts the Message back, uncounted, when the number disconnects between showTyping and send", async () => {
    const { executor, fake } = setup();
    await connectAs(INSTANCE_NAME);
    const { campaign, messageId } = await claimOne(executor);
    fake.disconnectBeforeSend();

    await expectExecutionError(executor.sendClaimedCampaignMessage(messageId), "sender_disconnected", 409);

    expect(fake.presences).toHaveLength(1);
    expect(fake.sends).toHaveLength(0);
    const [message] = await messagesOf(campaign.id);
    expect(message).toMatchObject({ status: MessageStatus.PENDING, retryCount: 0, errorMessage: null, sendAttemptedAt: null, messageId: null });
    expect(await campaignOf(campaign.id)).toMatchObject({ sentCount: 0, failedCount: 0 });
  });

  it("verifies Evolution connection once per message (two HTTP calls, one findFirst, zero findUnique) on first attempt and retry", async () => {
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
    const fake = createFakeEvolutionServer({ omitStatusJid: true });
    const clock = createClock();
    const evolution = new EvolutionAPI("http://evolution.test", "admin-key", fake.fetch);
    const executor = createCampaignExecutor({
      database: prisma,
      sender: createEvolutionMessageSender({ database: trackedDatabase, evolution: () => evolution }),
      now: clock.now,
      noticesCarryOptOut: false,
      random: () => 0,
    });
    await connectAs(INSTANCE_NAME);
    const { messageId } = await claimOne(executor);

    const result = await executor.sendClaimedCampaignMessage(messageId);
    expect(result.state).toBe("sent");
    expect(fake.presences).toHaveLength(1);
    expect(fake.sends).toHaveLength(1);
    expect(fake.statusRequests).toHaveLength(2);
    expect(fake.statusRequests[0]).toBe("/instance/status");
    expect(fake.statusRequests[1]).toMatch(/^\/instance\/info\//);
    expect(senderNumberOps.filter((op) => op === "findFirst")).toHaveLength(1);
    expect(senderNumberOps.filter((op) => op === "findUnique")).toHaveLength(0);

    // Retry with an existing providerMessageId skips showTyping and still makes only 2 connection HTTP calls.
    fake.statusRequests.length = 0;
    senderNumberOps.length = 0;
    clock.advanceSeconds(20);
    const retryCampaign = await seedCampaign({}, [{ status: MessageStatus.PENDING, messageId: PERSISTED_ID, sendAttemptedAt: new Date("2026-09-29T11:59:00Z") }]);
    await executor.initializeCampaignExecution(retryCampaign.id, "run-retry");
    const retryClaim = await executor.claimNextCampaignMessage(retryCampaign.id, "run-retry");
    if (retryClaim.state !== "claimed") throw new Error("expected retry message to be claimed");

    const retryResult = await executor.sendClaimedCampaignMessage(retryClaim.messageId);
    expect(retryResult.state).toBe("sent");
    expect(fake.statusRequests).toHaveLength(2);
    expect(fake.statusRequests[0]).toBe("/instance/status");
    expect(fake.statusRequests[1]).toMatch(/^\/instance\/info\//);
    expect(senderNumberOps.filter((op) => op === "findFirst")).toHaveLength(1);
    expect(senderNumberOps.filter((op) => op === "findUnique")).toHaveLength(0);
  });

  it("pauses a running Envio for its own run, releasing the claimed Message", async () => {
    const { executor } = setup();
    await connectAs(INSTANCE_NAME);
    const { campaign } = await claimOne(executor);

    await expect(executor.pauseCampaignExecution({ campaignId: campaign.id, runId: "run-stale" })).resolves.toMatchObject({ state: "unchanged" });
    expect((await campaignOf(campaign.id)).status).toBe(CampaignStatus.RUNNING);

    await expect(executor.pauseCampaignExecution({ campaignId: campaign.id, runId: "run-1" })).resolves.toMatchObject({ state: "paused" });
    const stored = await campaignOf(campaign.id);
    expect(stored.status).toBe(CampaignStatus.PAUSED);
    expect(stored.completedAt).toBeNull();
    expect((await messagesOf(campaign.id))[0].status).toBe(MessageStatus.PENDING);
  });
  it("does not redirect a claimed Message when the Número de envio changes", async () => {
    const { executor, fake } = setup();
    await connectAs(INSTANCE_NAME);
    const { campaign, messageId } = await claimOne(executor);
    await prisma.campaign.update({ where: { id: campaign.id }, data: { senderPhone: "5511998877665" } });
    await expectExecutionError(executor.sendClaimedCampaignMessage(messageId), "connection_mismatch", 409);
    expect(fake.sends).toHaveLength(0);
    expect((await campaignOf(campaign.id)).sentCount).toBe(0);
  });

  it("refuses to send a message that was never claimed", async () => {
    const { executor } = setup();
    await connectAs(INSTANCE_NAME);
    const campaign = await seedCampaign();
    await executor.initializeCampaignExecution(campaign.id, "run-1");
    const [message] = await messagesOf(campaign.id);

    await expectExecutionError(
      executor.sendClaimedCampaignMessage(message.id),
      "invalid_message_state",
      409,
    );
  });

  it("records a failed send once, even when the runner also reports the failure", async () => {
    const { executor, fake, clock } = setup();
    await connectAs(INSTANCE_NAME);
    const { campaign, messageId } = await claimOne(executor);
    fake.failNextSend(503, "Evolution Go unavailable");
    const sendError = "Evolution Go error (503): Evolution Go unavailable";

    await expect(executor.sendClaimedCampaignMessage(messageId)).rejects.toThrow(sendError);
    const reported = await executor.failClaimedCampaignMessage(messageId, sendError);

    expect(reported.state).toBe("unchanged");
    const [message] = await messagesOf(campaign.id);
    expect(message).toMatchObject({
      status: MessageStatus.FAILED,
      errorMessage: sendError,
      retryCount: 1,
      lastRetryAt: clock.now(),
    });
    const stored = await campaignOf(campaign.id);
    expect(stored.failedCount).toBe(1);
    expect(stored.sentCount).toBe(0);
  });

  it("fails a claimed message reported by the runner exactly once", async () => {
    const { executor } = setup();
    const { campaign, messageId } = await claimOne(executor);

    const first = await executor.failClaimedCampaignMessage(messageId, "tick crashed");
    const second = await executor.failClaimedCampaignMessage(messageId, "tick crashed");

    expect(first.state).toBe("failed");
    expect(second.state).toBe("unchanged");
    expect((await campaignOf(campaign.id)).failedCount).toBe(1);
  });
});

describe("sending a Template with an image", () => {
  const PNG = fakePng().bytes;
  const templateNames: string[] = [];

  async function imageTemplateId() {
    const name = `img_${randomUUID().replace(/-/g, "").slice(0, 12)}`;
    templateNames.push(name);
    const template = await prisma.template.create({
      data: { name, body: "Olá {{nome}}", variables: [{ name: "nome", example: "Maria" }], approvalStatus: "APPROVED", approvalSimulated: true, imageData: Buffer.from(PNG), imageType: "image/png" },
    });
    return template.id;
  }

  afterEach(async () => {
    await prisma.campaign.deleteMany({ where: { id: { in: createdCampaignIds.splice(0) } } });
    await prisma.template.deleteMany({ where: { name: { in: templateNames.splice(0) } } });
  });

  it("delivers the image with the rendered body and the opt-out line as its caption, once", async () => {
    const { executor, fake } = setup();
    await connectAs(INSTANCE_NAME);
    const { campaign, messageId } = await claimOne(executor, { templateId: await imageTemplateId() });

    const result = await executor.sendClaimedCampaignMessage(messageId);
    const again = await executor.sendClaimedCampaignMessage(messageId);

    expect(result.state).toBe("sent");
    expect(again.state).toBe("already_sent");
    expect(fake.sends).toHaveLength(1);
    expect(fake.sends[0]).toMatchObject({ path: "/send/media", phone: "5511987654300", text: "Olá contato 0", file: { type: "image/png", bytes: Array.from(PNG) } });
    const [message] = await messagesOf(campaign.id);
    expect(message).toMatchObject({ status: MessageStatus.SENT, messageId: fake.sends[0].providerMessageId });
    expect(fake.sends[0].providerMessageId).toMatch(/^3EB0[0-9A-F]{18}$/);
  });

  it("reuses the provider id persisted by an interrupted image attempt, so a retry cannot deliver twice", async () => {
    const { executor, fake } = setup();
    await connectAs(INSTANCE_NAME);
    const { messageId } = await claimOne(executor, { templateId: await imageTemplateId() });
    await prisma.message.update({ where: { id: messageId }, data: { messageId: PERSISTED_ID, sendAttemptedAt: new Date() } });

    const result = await executor.sendClaimedCampaignMessage(messageId);

    expect(result).toMatchObject({ state: "sent", providerMessageId: PERSISTED_ID });
    expect(fake.sends.map((send) => [send.path, send.providerMessageId])).toEqual([["/send/media", PERSISTED_ID]]);
  });

  it.each([
    ["an unexpected stored type", { imageData: Buffer.from(PNG), imageType: "image/gif" }],
    ["a stored type with no bytes", { imageData: null, imageType: "image/png" }],
  ])("fails the Message instead of sending text without the image: %s", async (_label, columns) => {
    const { executor, fake } = setup();
    await connectAs(INSTANCE_NAME);
    const { campaign, messageId } = await claimOne(executor, { templateId: await imageTemplateId() });
    const { templateId } = await prisma.campaign.findUniqueOrThrow({ where: { id: campaign.id } });
    await prisma.template.update({ where: { id: templateId }, data: columns });

    await expect(executor.sendClaimedCampaignMessage(messageId)).rejects.toThrow("A imagem do modelo");

    expect(fake.sends).toHaveLength(0);
    const [message] = await messagesOf(campaign.id);
    expect(message).toMatchObject({ status: MessageStatus.FAILED, errorMessage: expect.stringContaining("A imagem do modelo") });
    expect((await campaignOf(campaign.id)).failedCount).toBe(1);
  });

  it("still sends a Template without an image as plain text", async () => {
    const { executor, fake } = setup();
    await connectAs(INSTANCE_NAME);
    const campaign = await seedCampaign();
    await executor.initializeCampaignExecution(campaign.id, "run-1");
    const claim = await executor.claimNextCampaignMessage(campaign.id, "run-1");
    if (claim.state !== "claimed") throw new Error("expected a claim");

    await executor.sendClaimedCampaignMessage(claim.messageId);

    expect(fake.sends.map((send) => send.path)).toEqual(["/send/text"]);
    expect(fake.sends[0].file).toBeUndefined();
  });

  it("moves an image Message to Entregue and Lida from the real webhook", async () => {
    const { executor } = setup();
    await connectAs("image-tracking-test");
    const connection = await prisma.senderNumber.findUniqueOrThrow({ where: { id: INSTITUTION_SENDER_ID } });
    const { campaign, messageId } = await claimOne(executor, { templateId: await imageTemplateId() });
    const sent = await executor.sendClaimedCampaignMessage(messageId);
    if (sent.state !== "sent") throw new Error("expected a send");
    const previousSecret = process.env.EVOLUTION_WEBHOOK_SECRET;
    process.env.EVOLUTION_WEBHOOK_SECRET = "integration-only-secret";
    try {
      for (const [state, expected] of [["Delivered", "DELIVERED"], ["Read", "READ"]] as const) {
        const response = await receiveWebhook(new Request("http://localhost/api/webhooks/evolution", {
          method: "POST", headers: { "Content-Type": "application/json", "x-evolution-webhook-secret": "integration-only-secret" },
          body: JSON.stringify({ event: "Receipt", state, instanceId: connection.providerAccountId, data: { Chat: "5511987654300@s.whatsapp.net", Sender: "5511000000000:1@s.whatsapp.net", IsFromMe: false, MessageIDs: [sent.providerMessageId], Timestamp: "2026-10-01T00:00:00Z", Type: state.toLowerCase() } }),
        }));
        expect(response.status).toBe(200);
        expect((await messagesOf(campaign.id))[0].status).toBe(expected);
      }
      expect(await campaignOf(campaign.id)).toMatchObject({ deliveredCount: 1, readCount: 1 });
    } finally {
      if (previousSecret === undefined) delete process.env.EVOLUTION_WEBHOOK_SECRET;
      else process.env.EVOLUTION_WEBHOOK_SECRET = previousSecret;
    }
  });

  function createObservedSetup() {
    const connectionString = assertTestDatabaseUrl(process.env.DATABASE_URL, "campaign-executor-sql");
    const observed = new PrismaClient({
      adapter: new PrismaPg({ connectionString }),
      log: [{ emit: "event", level: "query" }],
    });
    const queries: string[] = [];
    observed.$on("query", (event) => {
      queries.push(event.query);
    });
    const fake = createFakeEvolutionServer();
    const clock = createClock();
    const evolution = new EvolutionAPI("http://evolution.test", "admin-key", fake.fetch);
    const executor = createCampaignExecutor({
      database: observed,
      sender: createEvolutionMessageSender({ database: observed, evolution: () => evolution }),
      now: clock.now,
      noticesCarryOptOut: false,
      random: () => 0,
    });
    const imageDataQueries = () => queries.filter((sql) => sql.includes("image_data"));
    return { observed, executor, fake, clock, queries, imageDataQueries };
  }

  it("reads image_data at most once across multiple recipients in the same campaign", async () => {
    const { observed, executor, fake, clock, queries, imageDataQueries } = createObservedSetup();
    try {
      await connectAs(INSTANCE_NAME);
      const templateId = await imageTemplateId();
      const campaign = await seedCampaign({ templateId }, [{}, {}, {}]);
      await executor.initializeCampaignExecution(campaign.id, "run-1");

      queries.length = 0;
      for (let i = 0; i < 3; i += 1) {
        const claim = await executor.claimNextCampaignMessage(campaign.id, "run-1");
        if (claim.state !== "claimed") throw new Error(`expected claim #${i}, got ${claim.state}`);
        const sent = await executor.sendClaimedCampaignMessage(claim.messageId);
        expect(sent.state).toBe("sent");
        clock.advanceSeconds(60);
      }

      expect(fake.sends).toHaveLength(3);
      for (const send of fake.sends) {
        expect(send).toMatchObject({ path: "/send/media", file: { type: "image/png", bytes: Array.from(PNG) } });
      }
      expect(imageDataQueries()).toHaveLength(1);
    } finally {
      await observed.$disconnect();
    }
  });

  it("performs zero image_data queries for text-only templates and early-returned messages", async () => {
    const { observed, executor, queries, imageDataQueries } = createObservedSetup();
    try {
      await connectAs(INSTANCE_NAME);

      // Text-only campaign
      const textCampaign = await seedCampaign();
      await executor.initializeCampaignExecution(textCampaign.id, "run-text");
      const textClaim = await executor.claimNextCampaignMessage(textCampaign.id, "run-text");
      if (textClaim.state !== "claimed") throw new Error("expected text claim");

      // Image campaign with early-return states: already SENT, SKIPPED, and PAUSED campaign
      const templateId = await imageTemplateId();
      const sentCampaign = await seedCampaign({ templateId, status: CampaignStatus.RUNNING }, [{ status: MessageStatus.SENT, messageId: "already-sent-1" }]);
      const [alreadySentMsg] = await messagesOf(sentCampaign.id);

      const skippedCampaign = await seedCampaign({ templateId, status: CampaignStatus.RUNNING }, [{ status: MessageStatus.SKIPPED }]);
      const [skippedMsg] = await messagesOf(skippedCampaign.id);

      const pausedCampaign = await seedCampaign({ templateId, status: CampaignStatus.PAUSED }, [{ status: MessageStatus.QUEUED }]);
      const [pausedMsg] = await messagesOf(pausedCampaign.id);

      queries.length = 0;
      expect((await executor.sendClaimedCampaignMessage(textClaim.messageId)).state).toBe("sent");
      expect((await executor.sendClaimedCampaignMessage(alreadySentMsg.id)).state).toBe("already_sent");
      expect((await executor.sendClaimedCampaignMessage(skippedMsg.id)).state).toBe("skipped");
      expect((await executor.sendClaimedCampaignMessage(pausedMsg.id)).state).toBe("skipped");

      expect(imageDataQueries()).toHaveLength(0);
    } finally {
      await observed.$disconnect();
    }
  });

  it("coalesces concurrent sends for the same template version into a single image_data query", async () => {
    const { observed, executor, fake, queries, imageDataQueries } = createObservedSetup();
    try {
      await connectAs(INSTANCE_NAME);
      const templateId = await imageTemplateId();
      const campaign = await seedCampaign(
        { templateId, status: CampaignStatus.RUNNING },
        [{ status: MessageStatus.QUEUED }, { status: MessageStatus.QUEUED }, { status: MessageStatus.QUEUED }],
      );
      const messages = await messagesOf(campaign.id);

      queries.length = 0;
      const results = await Promise.all(
        messages.map((message) => executor.sendClaimedCampaignMessage(message.id)),
      );

      expect(results.map((r) => r.state)).toEqual(["sent", "sent", "sent"]);
      expect(fake.sends).toHaveLength(3);
      expect(imageDataQueries()).toHaveLength(1);
    } finally {
      await observed.$disconnect();
    }
  });

  it("fetches updated image bytes after a template is updated without restarting the executor", async () => {
    const { observed, executor, fake, clock, queries, imageDataQueries } = createObservedSetup();
    try {
      await connectAs(INSTANCE_NAME);
      const templateId = await imageTemplateId();

      // First campaign sends original PNG
      const first = await claimOne(executor, { templateId });
      queries.length = 0;
      expect((await executor.sendClaimedCampaignMessage(first.messageId)).state).toBe("sent");
      expect(imageDataQueries()).toHaveLength(1);
      expect(fake.sends[0].file?.bytes).toEqual(Array.from(PNG));

      // Mark first campaign completed, then update the template image (which advances updatedAt)
      await prisma.campaign.update({ where: { id: first.campaign.id }, data: { status: CampaignStatus.COMPLETED } });
      const updatedPng = new Uint8Array([...PNG, 42, 99]);
      await prisma.template.update({
        where: { id: templateId },
        data: { imageData: Buffer.from(updatedPng), updatedAt: new Date(Date.now() + 5_000) },
      });

      clock.advanceSeconds(60);
      const second = await claimOne(executor, { templateId });
      expect((await executor.sendClaimedCampaignMessage(second.messageId)).state).toBe("sent");

      expect(imageDataQueries()).toHaveLength(2);
      expect(fake.sends[1].file?.bytes).toEqual(Array.from(updatedPng));
    } finally {
      await observed.$disconnect();
    }
  });

  it("does not cache TemplateImageError failures when the image record is later repaired", async () => {
    const { observed, executor, fake, clock } = createObservedSetup();
    try {
      await connectAs(INSTANCE_NAME);
      const templateId = await imageTemplateId();
      const original = await prisma.template.findUniqueOrThrow({
        where: { id: templateId },
        select: { updatedAt: true },
      });

      // Corrupt imageData while keeping the exact same updatedAt timestamp
      await prisma.template.update({
        where: { id: templateId },
        data: { imageData: null, updatedAt: original.updatedAt },
      });

      const first = await claimOne(executor, { templateId });
      await expect(executor.sendClaimedCampaignMessage(first.messageId)).rejects.toThrow("A imagem do modelo");
      expect(fake.sends).toHaveLength(0);

      // Repair imageData with the exact same updatedAt timestamp — must not have cached the failure
      await prisma.template.update({
        where: { id: templateId },
        data: { imageData: Buffer.from(PNG), updatedAt: original.updatedAt },
      });

      clock.advanceSeconds(60);
      const second = await claimOne(executor, { templateId });
      expect((await executor.sendClaimedCampaignMessage(second.messageId)).state).toBe("sent");
      expect(fake.sends).toHaveLength(1);
    } finally {
      await observed.$disconnect();
    }
  });
});

describe("sends whose provider assigns the message id", () => {
  it("sends the notice with the opt-out button and keeps the id the provider returned", async () => {
    const { executor, fake, clock } = setup({ quickReplyButtons: true });
    await connectAs(INSTANCE_NAME);
    const { campaign, messageId } = await claimOne(executor);

    const result = await executor.sendClaimedCampaignMessage(messageId);

    expect(fake.sends).toMatchObject([{ path: "/send/button", text: "Olá contato 0" }]);
    expect(result).toMatchObject({ state: "sent", providerMessageId: fake.sends[0].providerMessageId });
    const [message] = await messagesOf(campaign.id);
    expect(message).toMatchObject({ status: MessageStatus.SENT, messageId: fake.sends[0].providerMessageId, sendAttemptedAt: clock.now() });
  });

  it("never repeats a send that may have gone out: a failed attempt is final, not retried", async () => {
    const { executor, fake, clock } = setup({ quickReplyButtons: true });
    await connectAs(INSTANCE_NAME);
    const { campaign, messageId } = await claimOne(executor, { autoRetry: true, maxRetries: 3, retryDelay: 0 });
    fake.failNextSend(500, "context deadline exceeded");

    await expect(executor.sendClaimedCampaignMessage(messageId)).rejects.toThrow("context deadline exceeded");
    clock.advanceMinutes(10);

    expect(await executor.claimNextCampaignMessage(campaign.id, "run-1")).toMatchObject({ state: "completed" });
    expect(fake.sends).toHaveLength(0);
    const [message] = await messagesOf(campaign.id);
    expect(message).toMatchObject({ status: MessageStatus.FAILED, messageId: null, errorMessage: UNCONFIRMED_SEND_MESSAGE });
  });

  it("does not send again after a crash left an unconfirmed attempt, even when the run restarts", async () => {
    const { executor, fake } = setup({ quickReplyButtons: true });
    await connectAs(INSTANCE_NAME);
    const campaign = await seedCampaign({ status: CampaignStatus.FAILED, failedCount: 0 }, [{ status: MessageStatus.QUEUED, sendAttemptedAt: new Date("2026-09-29T11:00:00Z") }, {}]);

    await executor.initializeCampaignExecution(campaign.id, "run-2");
    const first = await executor.claimNextCampaignMessage(campaign.id, "run-2");
    if (first.state !== "claimed") throw new Error(`expected a claim, got ${first.state}`);
    const result = await executor.sendClaimedCampaignMessage(first.messageId);

    expect(result).toMatchObject({ state: "unconfirmed" });
    expect(fake.sends).toHaveLength(0);
    const [unconfirmed] = await messagesOf(campaign.id);
    expect(unconfirmed).toMatchObject({ status: MessageStatus.FAILED, errorMessage: UNCONFIRMED_SEND_MESSAGE });
    expect((await campaignOf(campaign.id)).failedCount).toBe(1);

    await executor.failCampaignExecution({ runId: "run-2" }, "operator stopped");
    await executor.initializeCampaignExecution(campaign.id, "run-3");
    expect((await messagesOf(campaign.id))[0].status).toBe(MessageStatus.FAILED);
    expect((await campaignOf(campaign.id)).failedCount).toBe(1);
  });

  it("retries a button send that failed before any attempt was recorded", async () => {
    const { executor, fake, clock } = setup({ quickReplyButtons: true });
    await connectAs(INSTANCE_NAME);
    const { campaign, messageId } = await claimOne(executor, { autoRetry: true, maxRetries: 3, retryDelay: 0 });
    await prisma.campaign.update({ where: { id: campaign.id }, data: { senderPhone: "5511998877665" } });
    await expectExecutionError(executor.sendClaimedCampaignMessage(messageId), "connection_mismatch", 409);
    await executor.failClaimedCampaignMessage(messageId, "Número de envio mudou");
    await prisma.campaign.update({ where: { id: campaign.id }, data: { senderPhone: "5511987654300" } });
    clock.advanceMinutes(1);

    const retry = await executor.claimNextCampaignMessage(campaign.id, "run-1");
    if (retry.state !== "claimed") throw new Error(`expected a retry, got ${retry.state}`);
    await executor.sendClaimedCampaignMessage(retry.messageId);

    expect(fake.sends).toHaveLength(1);
    expect((await messagesOf(campaign.id))[0].status).toBe(MessageStatus.SENT);
  });
});

// The real Meta adapter over a fake of Graph API's edge, answering with responses captured from the live API.
describe("sending through the Meta Cloud API", () => {
  function setupMeta() {
    const graph = createFakeGraph();
    const clock = createClock();
    const api = new MetaCloudAPI({ accessToken: "test-token", phoneNumberId: "100000000000001" }, graph.fetch);
    const executor = createCampaignExecutor({
      database: prisma,
      sender: createMetaMessageSender({ meta: () => api }),
      now: clock.now,
      random: () => 0,
    });
    return { executor, graph, clock };
  }

  async function claimMeta(executor: ReturnType<typeof setupMeta>["executor"], overrides: CampaignOverrides = {}) {
    const campaign = await seedCampaign(overrides, [{ customData: { nome: "Ana" } }]);
    await executor.initializeCampaignExecution(campaign.id, "run-1");
    const claim = await executor.claimNextCampaignMessage(campaign.id, "run-1");
    if (claim.state !== "claimed") throw new Error(`expected a claim, got ${claim.state}`);
    return { campaign, messageId: claim.messageId };
  }

  it("sends the Template with each Campo as a named parameter and keeps Meta's id", async () => {
    const { executor, graph, clock } = setupMeta();
    const { campaign, messageId } = await claimMeta(executor);

    const result = await executor.sendClaimedCampaignMessage(messageId);

    expect(graph.sends()).toHaveLength(1);
    expect(graph.sends()[0].body?.template).toEqual({
      name: metaTemplateName(FIXTURE_TEMPLATE_NAME),
      language: { code: "pt_BR" },
      components: [{ type: "body", parameters: [{ type: "text", parameter_name: "nome", text: "Ana" }] }],
    });
    expect(result).toMatchObject({ state: "sent", providerMessageId: "wamid.TEST1" });
    const [message] = await messagesOf(campaign.id);
    expect(message).toMatchObject({ status: MessageStatus.SENT, messageId: "wamid.TEST1", sendAttemptedAt: clock.now() });
  });

  it("records Meta's refusal as the reason, not as an unconfirmed send, and never retries it", async () => {
    const { executor, graph, clock } = setupMeta();
    const { campaign, messageId } = await claimMeta(executor, { autoRetry: true, maxRetries: 3, retryDelay: 0 });
    graph.failNextSend(404, CAPTURED.templateMissing);

    await expect(executor.sendClaimedCampaignMessage(messageId)).rejects.toThrow(/Meta 132001/);
    clock.advanceMinutes(10);

    expect(await executor.claimNextCampaignMessage(campaign.id, "run-1")).toMatchObject({ state: "completed" });
    expect(graph.sends()).toHaveLength(1);
    const [message] = await messagesOf(campaign.id);
    expect(message).toMatchObject({ status: MessageStatus.FAILED, messageId: null, sendAttemptedAt: null });
    expect(message.errorMessage).toMatch(/^Meta 132001: Template name does not exist/);
    expect((await campaignOf(campaign.id)).failedCount).toBe(1);
  });

  it("retries a send Meta refused for a temporary reason", async () => {
    const { executor, graph, clock } = setupMeta();
    const { campaign, messageId } = await claimMeta(executor, { autoRetry: true, maxRetries: 3, retryDelay: 1 });
    graph.failNextSend(400, THROUGHPUT_LIMIT);
    await expect(executor.sendClaimedCampaignMessage(messageId)).rejects.toThrow(/Meta 130429/);
    clock.advanceMinutes(2);

    const retry = await executor.claimNextCampaignMessage(campaign.id, "run-1");
    if (retry.state !== "claimed") throw new Error(`expected a retry, got ${retry.state}`);
    await executor.sendClaimedCampaignMessage(retry.messageId);

    expect(graph.sends()).toHaveLength(2);
    expect((await messagesOf(campaign.id))[0]).toMatchObject({ status: MessageStatus.SENT, messageId: "wamid.TEST1" });
  });

  it("reports a refused token as a connection problem with Meta's reason", async () => {
    const { executor, graph } = setupMeta();
    const { campaign, messageId } = await claimMeta(executor);
    graph.failNextSend(401, CAPTURED.authentication);

    // Nothing went out: the runner pauses the Envio until the token is fixed, and the Message waits.
    const error = await executor.sendClaimedCampaignMessage(messageId).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(CampaignExecutionError);
    expect(error).toMatchObject({ code: "sender_disconnected", message: "Meta 190: Authentication Error" });

    const [message] = await messagesOf(campaign.id);
    expect(message).toMatchObject({ status: MessageStatus.PENDING, sendAttemptedAt: null, errorMessage: null, retryCount: 0 });
    expect((await campaignOf(campaign.id)).failedCount).toBe(0);
  });
});

describe("a status that beats Meta's message id", () => {
  const APP_SECRET = "integration-only-app-secret";

  function setupMeta() {
    const graph = createFakeGraph();
    const clock = createClock();
    const api = new MetaCloudAPI({ accessToken: "test-token", phoneNumberId: "100000000000001" }, graph.fetch);
    const executor = createCampaignExecutor({
      database: prisma,
      sender: createMetaMessageSender({ meta: () => api }),
      now: clock.now,
      random: () => 0,
    });
    // The real Meta webhook route handler; the fake Graph's first id is wamid.TEST1.
    const webhook = async (status: "sent" | "delivered" | "read", id = "wamid.TEST1") => {
      const body = JSON.stringify({
        object: "whatsapp_business_account",
        entry: [{ id: "1", changes: [{ field: "messages", value: {
          messaging_product: "whatsapp",
          metadata: { display_phone_number: "15550100004", phone_number_id: "100000000000001" },
          statuses: [{ id, status, timestamp: "1792635800", recipient_id: "5511990000036" }],
        } }] }],
      });
      const response = await handleMetaWebhook(
        new Request("http://localhost/api/webhooks/meta", {
          method: "POST",
          headers: { "x-hub-signature-256": `sha256=${createHmac("sha256", APP_SECRET).update(body).digest("hex")}` },
          body,
        }),
        {
          database: prisma,
          sender: { send: async () => ({ messageId: null }) } as never,
          appSecret: APP_SECRET,
          phoneNumberId: "100000000000001",
        },
      );
      expect(response.status).toBe(200);
    };
    return { executor, webhook, clock };
  }

  async function claimOne(executor: ReturnType<typeof setupMeta>["executor"]) {
    const campaign = await seedCampaign({}, [{ customData: { nome: "Ana" } }]);
    await executor.initializeCampaignExecution(campaign.id, "run-1");
    const claim = await executor.claimNextCampaignMessage(campaign.id, "run-1");
    if (claim.state !== "claimed") throw new Error(`expected a claim, got ${claim.state}`);
    return { campaign, messageId: claim.messageId };
  }

  const heldCount = (id = "wamid.TEST1") => prisma.pendingMessageStatus.count({ where: { providerMessageId: id } });

  it("applies a delivered status that arrived first, counting it once", async () => {
    const { executor, webhook } = setupMeta();
    const { campaign, messageId } = await claimOne(executor);

    await webhook("delivered");
    expect(await heldCount()).toBe(1);

    await executor.sendClaimedCampaignMessage(messageId);

    const [message] = await messagesOf(campaign.id);
    expect(message).toMatchObject({ status: MessageStatus.DELIVERED, messageId: "wamid.TEST1" });
    expect(message.deliveredAt).not.toBeNull();
    expect(await campaignOf(campaign.id)).toMatchObject({ sentCount: 1, deliveredCount: 1, readCount: 0 });
    expect(await heldCount()).toBe(0);

    // The same status arriving again is a repeat, not a second delivery.
    await webhook("delivered");
    expect(await campaignOf(campaign.id)).toMatchObject({ sentCount: 1, deliveredCount: 1 });
    expect(await heldCount()).toBe(0);
  });

  it("applies held delivered and read statuses by rank, whichever arrived first", async () => {
    const { executor, webhook } = setupMeta();
    const { campaign, messageId } = await claimOne(executor);

    await webhook("read");
    await webhook("delivered");
    await executor.sendClaimedCampaignMessage(messageId);

    expect((await messagesOf(campaign.id))[0].status).toBe(MessageStatus.READ);
    expect(await campaignOf(campaign.id)).toMatchObject({ sentCount: 1, deliveredCount: 1, readCount: 1 });
  });

  it("leaves the usual order unchanged: send first, then the status", async () => {
    const { executor, webhook } = setupMeta();
    const { campaign, messageId } = await claimOne(executor);

    await executor.sendClaimedCampaignMessage(messageId);
    await webhook("delivered");

    expect((await messagesOf(campaign.id))[0].status).toBe(MessageStatus.DELIVERED);
    expect(await campaignOf(campaign.id)).toMatchObject({ sentCount: 1, deliveredCount: 1 });
    expect(await heldCount()).toBe(0);
  });

  it("prunes held statuses that never match after the window", async () => {
    const { webhook } = setupMeta();
    await webhook("delivered", "wamid.TEST-orphan");
    const now = new Date();

    await pruneHeldMessageStatuses(prisma, new Date(now.getTime() + 60_000));
    expect(await heldCount("wamid.TEST-orphan")).toBe(1);
    await pruneHeldMessageStatuses(prisma, new Date(now.getTime() + 30 * 60_000));
    expect(await heldCount("wamid.TEST-orphan")).toBe(0);
  });
});

describe("failing a campaign run", () => {
  it("fails the current run and returns in-flight messages to PENDING", async () => {
    const { executor } = setup();
    const campaign = await seedCampaign({}, [{}, {}]);
    await executor.initializeCampaignExecution(campaign.id, "run-1");
    await executor.claimNextCampaignMessage(campaign.id, "run-1");

    const result = await executor.failCampaignExecution({ runId: "run-1" }, "runner crashed");

    expect(result).toMatchObject({ campaignId: campaign.id, state: "failed" });
    expect((await campaignOf(campaign.id)).status).toBe(CampaignStatus.FAILED);
    expect((await messagesOf(campaign.id)).map((message) => message.status)).toEqual([
      MessageStatus.PENDING,
      MessageStatus.PENDING,
    ]);
  });

  it("leaves the campaign alone when the run has been superseded", async () => {
    const { executor } = setup();
    const campaign = await seedCampaign();
    await executor.initializeCampaignExecution(campaign.id, "run-1");

    const result = await executor.failCampaignExecution(
      { campaignId: campaign.id, runId: "run-old" },
      "runner crashed",
    );

    expect(result.state).toBe("unchanged");
    expect((await campaignOf(campaign.id)).status).toBe(CampaignStatus.RUNNING);
  });
});
