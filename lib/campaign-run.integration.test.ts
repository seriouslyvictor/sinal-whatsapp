import { randomUUID } from "node:crypto";

import { CampaignStatus, MessageStatus, type Prisma } from "@prisma/client";
import { Queue } from "bullmq";
import pino from "pino";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";

import { createCampaignExecutor } from "@/lib/campaign-executor";
import { createCampaignObserver } from "@/lib/campaign-observability";
import { createPrismaCampaignEventStore } from "@/lib/campaign-observability-runtime";
import { recoverStuckEnvios } from "@/lib/campaign-recovery";
import { createCampaignTickQueue, getRedisConnection } from "@/lib/campaign-queue";
import { createCampaignRunner, type CampaignTick } from "@/lib/campaign-runner";
import { createCampaignWorker } from "@/lib/campaign-worker";
import { EvolutionAPIError } from "@/lib/evolution-api";
import { EVOLUTION_CAPABILITIES } from "@/lib/evolution-capabilities";
import { createVerifiedConnection, RECIPIENT_WITHOUT_WHATSAPP, RecipientUnreachableError, type MessageSender } from "@/lib/message-sender";
import { ensureFixtureTemplateId, FIXTURE_CREATED_BY } from "@/lib/test-support/campaign-fixtures";
import { createTestPrismaClient } from "@/lib/test-support/test-prisma";

// A whole Envio through the real executor, runner and worker, on a real Postgres
// and Redis. Only the Messaging Provider is doubled, refusing the way the
// Evolution sender does (lib/evolution-message-sender.integration.test.ts).
const prisma = createTestPrismaClient("campaign-run");

const WITHOUT_WHATSAPP = "5511900000099";
const PACING = { minGapSeconds: 0, maxGapSeconds: 0 };

const bullQueues: Queue<CampaignTick>[] = [];
const workers: ReturnType<typeof createCampaignWorker>[] = [];
const createdCampaignIds: string[] = [];

async function waitFor(assertion: () => Promise<void> | void) {
  let lastError: unknown;
  for (let attempt = 0; attempt < 200; attempt += 1) {
    try {
      await assertion();
      return;
    } catch (error) {
      lastError = error;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  }
  throw lastError;
}

function setup() {
  const sent: string[] = [];
  const attempts: string[] = [];
  // A number here fails its next send with an unexpected error, which stops the run.
  const breakdowns = new Set<string>();
  const sender: MessageSender = {
    capabilities: { ...EVOLUTION_CAPABILITIES, pacing: PACING, typingIndicator: false },
    async assertConnection() {
      return createVerifiedConnection();
    },
    async send({ recipient, recordSendAttempt, providerMessageId }) {
      attempts.push(recipient);
      const id = providerMessageId ?? `3EB0${randomUUID().replace(/-/g, "").slice(0, 18).toUpperCase()}`;
      if (!providerMessageId) await recordSendAttempt(id);
      if (recipient === WITHOUT_WHATSAPP) throw new RecipientUnreachableError();
      if (breakdowns.delete(recipient)) throw new EvolutionAPIError(500, JSON.stringify({ error: "internal error" }));
      sent.push(recipient);
      return id;
    },
  };
  const executor = createCampaignExecutor({ database: prisma, sender });
  const bullQueue = new Queue<CampaignTick>(`campaign-run-${randomUUID()}`, { connection: getRedisConnection() });
  bullQueues.push(bullQueue);
  const tickQueue = createCampaignTickQueue(bullQueue);
  const runner = createCampaignRunner({
    queue: tickQueue,
    pacing: PACING,
    observer: createCampaignObserver({ logger: pino({ level: "silent" }), eventStore: createPrismaCampaignEventStore(prisma) }),
    executor: {
      initialize: executor.initializeCampaignExecution,
      recover: executor.recoverCampaignExecution,
      claim: executor.claimNextCampaignMessage,
      send: executor.sendClaimedCampaignMessage,
      fail: executor.failCampaignExecution,
      pause: executor.pauseCampaignExecution,
    },
  });
  workers.push(createCampaignWorker({ queueName: bullQueue.name, connection: getRedisConnection(), processor: runner.handleTick }));
  const recover = () => recoverStuckEnvios({ database: prisma, queue: bullQueue, runner });
  return { runner, sent, attempts, breakdowns, tickQueue, recover };
}

async function seedEnvio(phones: string[], overrides: Partial<Prisma.CampaignUncheckedCreateInput> = {}) {
  const campaign = await prisma.campaign.create({
    data: {
      name: "Run test",
      templateId: await ensureFixtureTemplateId(prisma),
      createdBy: FIXTURE_CREATED_BY,
      totalContacts: phones.length,
      autoRetry: true,
      maxRetries: 3,
      retryDelay: 0,
      ...overrides,
    },
  });
  createdCampaignIds.push(campaign.id);
  for (const [index, phone] of phones.entries()) {
    await prisma.message.create({
      data: { campaignId: campaign.id, phone, renderedMessage: `Olá ${index}`, createdAt: new Date(Date.UTC(2026, 0, 1, 0, 0, index)) },
    });
  }
  return campaign.id;
}

const envioOf = (id: string) => prisma.campaign.findUniqueOrThrow({ where: { id } });
const messagesOf = (campaignId: string) => prisma.message.findMany({ where: { campaignId }, orderBy: { createdAt: "asc" } });

beforeAll(async () => {
  await prisma.$connect();
});

afterEach(async () => {
  for (const worker of workers.splice(0)) await worker.close(true);
  for (const bullQueue of bullQueues.splice(0)) {
    await bullQueue.obliterate({ force: true });
    await bullQueue.close();
  }
  await prisma.campaign.deleteMany({ where: { id: { in: createdCampaignIds.splice(0) } } });
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe("an Envio with a Recipient who can't receive WhatsApp", () => {
  it("sends everyone else and completes, with only that Message Não entregue", async () => {
    const { runner, sent } = setup();
    const id = await seedEnvio(["5511900000001", WITHOUT_WHATSAPP, "5511900000003"]);

    await runner.start(id);

    await waitFor(async () => expect((await envioOf(id)).status).toBe(CampaignStatus.COMPLETED));
    expect(sent).toEqual(["5511900000001", "5511900000003"]);
    const messages = await messagesOf(id);
    expect(messages.map((message) => message.status)).toEqual([MessageStatus.SENT, MessageStatus.FAILED, MessageStatus.SENT]);
    expect(messages[1].errorMessage).toBe(RECIPIENT_WITHOUT_WHATSAPP);
    expect(await envioOf(id)).toMatchObject({ sentCount: 2, failedCount: 1 });
  });

  it("is not sent again by Tentar novamente after the Envio fails for another reason", async () => {
    const { runner, sent, attempts, breakdowns } = setup();
    const id = await seedEnvio([WITHOUT_WHATSAPP, "5511900000002", "5511900000003"]);
    breakdowns.add("5511900000002");

    await runner.start(id);
    await waitFor(async () => expect((await envioOf(id)).status).toBe(CampaignStatus.FAILED));

    // Tentar novamente starts a fresh run, as the start route does.
    await runner.start(id);
    await waitFor(async () => expect((await envioOf(id)).status).toBe(CampaignStatus.COMPLETED));

    expect(attempts.filter((phone) => phone === WITHOUT_WHATSAPP)).toHaveLength(1);
    expect(sent).toEqual(["5511900000002", "5511900000003"]);
    const messages = await messagesOf(id);
    expect(messages.map((message) => message.status)).toEqual([MessageStatus.FAILED, MessageStatus.SENT, MessageStatus.SENT]);
    expect(messages[0].errorMessage).toBe(RECIPIENT_WITHOUT_WHATSAPP);
    expect(await envioOf(id)).toMatchObject({ sentCount: 2, failedCount: 1 });
  });
});

describe("an Envio left in Enviando with nothing scheduled", () => {
  // As production found it after the worker lost Redis: RUNNING under a run whose
  // steps are gone, one Message picked up but never sent.
  async function seedDroppedEnvio() {
    const id = await seedEnvio(["5511900000001", "5511900000002", "5511900000003"], { status: CampaignStatus.RUNNING, runId: "lost-run", startedAt: new Date() });
    const [first] = await messagesOf(id);
    await prisma.message.update({ where: { id: first.id }, data: { status: MessageStatus.QUEUED } });
    return id;
  }

  it("is picked back up, sends every Recipient once and records the recovery", async () => {
    const { sent, recover } = setup();
    const id = await seedDroppedEnvio();

    expect(await recover()).toContain(id);

    await waitFor(async () => expect((await envioOf(id)).status).toBe(CampaignStatus.COMPLETED));
    expect(sent).toEqual(["5511900000001", "5511900000002", "5511900000003"]);
    const recovered = await prisma.campaignEvent.findFirst({ where: { campaignId: id, type: "run_recovered" } });
    expect(recovered?.data).toMatchObject({ previousRunId: "lost-run" });
  });

  it("is left alone while its run still has a step scheduled", async () => {
    const { sent, recover, tickQueue } = setup();
    const id = await seedDroppedEnvio();
    await tickQueue.enqueue({ campaignId: id, runId: "lost-run", tick: 4 }, 60);

    expect(await recover()).not.toContain(id);

    expect((await envioOf(id)).runId).toBe("lost-run");
    expect(sent).toEqual([]);
  });
});
