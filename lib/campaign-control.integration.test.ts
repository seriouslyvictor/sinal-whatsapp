import { randomUUID } from "node:crypto";

import {
  CampaignStatus,
  MessageStatus,
  type Prisma,
} from "@prisma/client";
import { Queue } from "bullmq";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";

import { createCampaignControl } from "@/lib/campaign-control";
import { createCampaignExecutor } from "@/lib/campaign-executor";
import {
  createCampaignTickQueue,
  getRedisConnection,
} from "@/lib/campaign-queue";
import { EVOLUTION_CAPABILITIES } from "@/lib/evolution-capabilities";
import { createCampaignRunner, type CampaignTick } from "@/lib/campaign-runner";
import type { SendingCaps } from "@/lib/sending-caps";
import { ensureFixtureTemplateId, ensureFixtureSenderNumber, fixtureSenderNumbers, FIXTURE_CREATED_BY } from "@/lib/test-support/campaign-fixtures";
import { createTestPrismaClient } from "@/lib/test-support/test-prisma";

// Runs against a real, migrated Postgres and a real Redis, like CI. Nothing
// here pairs a Connection, so no tick can reach the Messaging Provider: the
// sender double below only exists to satisfy the executor's contract.
const prisma = createTestPrismaClient("campaign-control");

const GENEROUS_CAPS: SendingCaps = { perCampaign: 1_000, perDay: 1_000_000 };
const NOW = new Date("2026-09-29T12:00:00");

const bullQueues: Queue<CampaignTick>[] = [];
const createdCampaignIds: string[] = [];

function setup(caps: SendingCaps = GENEROUS_CAPS, connected = true) {
  const bullQueue = new Queue<CampaignTick>(`campaign-control-${randomUUID()}`, {
    connection: getRedisConnection(),
  });
  bullQueues.push(bullQueue);

  const executor = createCampaignExecutor({
    database: prisma,
    sender: {
      capabilities: EVOLUTION_CAPABILITIES,
      async assertConnection() {
        throw new Error("control tests never send");
      },
      async send() {
        throw new Error("control tests never send");
      },
    },
    now: () => NOW,
  });
  const runner = createCampaignRunner({
    queue: createCampaignTickQueue(bullQueue),
    pacing: EVOLUTION_CAPABILITIES.pacing,
    executor: {
      initialize: executor.initializeCampaignExecution,
      recover: executor.recoverCampaignExecution,
      claim: executor.claimNextCampaignMessage,
      send: executor.sendClaimedCampaignMessage,
      fail: executor.failCampaignExecution,
      pause: executor.pauseCampaignExecution,
    },
  });
  const control = createCampaignControl({
    senderNumbers: fixtureSenderNumbers(prisma, connected),
    database: prisma,
    runner,
    caps,
    now: () => NOW,
  });

  return { control, runner, bullQueue, executor };
}

async function seedCampaign(
  overrides: Partial<Prisma.CampaignUncheckedCreateInput> = {},
  messages: { status?: MessageStatus; sentAt?: Date | null }[] = [{}, {}],
) {
  const campaign = await prisma.campaign.create({
    data: {
      name: "Control test",
      senderNumberId: await ensureFixtureSenderNumber(prisma),
      senderPhone: "5511987654300",
      templateId: await ensureFixtureTemplateId(prisma),
      createdBy: FIXTURE_CREATED_BY,
      totalContacts: messages.length,
      ...overrides,
    },
  });
  createdCampaignIds.push(campaign.id);

  for (const [index, message] of messages.entries()) {
    await prisma.message.create({
      data: {
        campaignId: campaign.id,
        phone: `55119876544${String(index).padStart(2, "0")}`,
        renderedMessage: `Olá contato ${index}`,
        createdAt: new Date(Date.UTC(2026, 0, 1, 0, 0, index)),
        ...message,
      },
    });
  }

  return campaign;
}

async function statusOf(campaignId: string) {
  const campaign = await prisma.campaign.findUniqueOrThrow({
    where: { id: campaignId },
  });
  return campaign.status;
}

beforeAll(async () => {
  await prisma.$connect();
});

afterEach(async () => {
  await prisma.campaign.deleteMany({
    where: { id: { in: createdCampaignIds.splice(0) } },
  });
  for (const bullQueue of bullQueues.splice(0)) {
    await bullQueue.obliterate({ force: true });
    await bullQueue.close();
  }
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe.each(["start", "resume"] as const)("%s", (action) => {
  it.each([CampaignStatus.DRAFT, CampaignStatus.PAUSED, CampaignStatus.FAILED])(
    `enters real sending from %s and queues the first tick`,
    async (status) => {
      const { control, bullQueue } = setup();
      const campaign = await seedCampaign({ status });

      const result = await control[action](campaign.id);

      expect(result).toMatchObject({
        ok: true,
        campaign: { id: campaign.id, status: CampaignStatus.RUNNING },
      });
      const stored = await prisma.campaign.findUniqueOrThrow({
        where: { id: campaign.id },
      });
      expect(result.ok && result.campaign.runId).toBe(stored.runId);
      expect(await bullQueue.count()).toBe(1);
    },
  );

  it.each([
    CampaignStatus.PENDING,
    CampaignStatus.RUNNING,
    CampaignStatus.COMPLETED,
    CampaignStatus.CANCELLED,
  ])(`is refused from %s without touching the Campaign`, async (status) => {
    const { control, bullQueue } = setup();
    const campaign = await seedCampaign({ status, runId: "previous-run" });

    const result = await control[action](campaign.id);

    expect(result).toEqual({
      ok: false,
      code: "invalid_campaign_state",
      message: `Campaign cannot ${action} from ${status}`,
    });
    const stored = await prisma.campaign.findUniqueOrThrow({
      where: { id: campaign.id },
    });
    expect(stored.status).toBe(status);
    expect(stored.runId).toBe("previous-run");
    expect(await bullQueue.count()).toBe(0);
  });

  it("is refused by the per-campaign Sending Cap without entering real sending", async () => {
    const { control, bullQueue } = setup({ perCampaign: 1, perDay: 1_000 });
    const campaign = await seedCampaign({ status: CampaignStatus.PAUSED });

    const result = await control[action](campaign.id);

    expect(result).toMatchObject({
      ok: false,
      code: "sending_cap_exceeded",
      message: expect.stringContaining("capped at 1 recipients"),
    });
    expect(await statusOf(campaign.id)).toBe(CampaignStatus.PAUSED);
    expect(await bullQueue.count()).toBe(0);
  });

  it("counts Messages already sent today, so pausing and resuming cannot reset the daily cap", async () => {
    const { control } = setup({ perCampaign: 10, perDay: 3 });
    const campaign = await seedCampaign({ status: CampaignStatus.PAUSED }, [
      { status: MessageStatus.SENT, sentAt: NOW },
      { status: MessageStatus.SENT, sentAt: NOW },
      {},
      {},
    ]);

    const result = await control[action](campaign.id);

    expect(result).toMatchObject({ ok: false, code: "sending_cap_exceeded" });
    expect(await statusOf(campaign.id)).toBe(CampaignStatus.PAUSED);
  });

  it("is refused when nothing is left to send", async () => {
    const { control } = setup();
    const campaign = await seedCampaign({}, [{ status: MessageStatus.SENT }]);

    const result = await control[action](campaign.id);

    expect(result).toMatchObject({ ok: false, code: "no_pending_messages" });
    expect(await statusOf(campaign.id)).toBe(CampaignStatus.DRAFT);
  });
});

describe("resume", () => {
  it("behaves exactly like start, refusals included", async () => {
    const { control } = setup({ perCampaign: 1, perDay: 1_000 });
    const campaign = await seedCampaign({ status: CampaignStatus.PAUSED });

    expect(await control.resume(campaign.id)).toEqual(
      await control.start(campaign.id),
    );
  });

  it("gives the Campaign a fresh run, so the paused run's pending tick stops", async () => {
    const { control, runner } = setup();
    const campaign = await seedCampaign();
    const started = await control.start(campaign.id);
    await control.pause(campaign.id);

    const resumed = await control.resume(campaign.id);

    expect(resumed.ok && resumed.campaign.runId).not.toBe(
      started.ok && started.campaign.runId,
    );
    const staleRunId = started.ok ? started.campaign.runId! : "";
    await expect(
      runner.tick({ campaignId: campaign.id, runId: staleRunId, tick: 1 }),
    ).resolves.toEqual({ state: "stopped" });
  });
});

describe("pause", () => {
  it.each([CampaignStatus.RUNNING, CampaignStatus.PENDING])(
    "pauses a %s Campaign",
    async (status) => {
      const { control } = setup();
      const campaign = await seedCampaign({ status });

      const result = await control.pause(campaign.id);

      expect(result).toMatchObject({
        ok: true,
        campaign: { id: campaign.id, status: CampaignStatus.PAUSED },
      });
      expect(await statusOf(campaign.id)).toBe(CampaignStatus.PAUSED);
    },
  );

  it.each([
    CampaignStatus.DRAFT,
    CampaignStatus.PAUSED,
    CampaignStatus.COMPLETED,
    CampaignStatus.CANCELLED,
    CampaignStatus.FAILED,
  ])("is refused from %s without touching the Campaign", async (status) => {
    const { control } = setup();
    const campaign = await seedCampaign({ status });

    const result = await control.pause(campaign.id);

    expect(result).toEqual({
      ok: false,
      code: "invalid_campaign_state",
      message: `Campaign cannot pause from ${status}`,
    });
    expect(await statusOf(campaign.id)).toBe(status);
  });

  it("takes effect on the running Campaign's next tick", async () => {
    const { control, runner } = setup();
    const campaign = await seedCampaign();
    const started = await control.start(campaign.id);
    const runId = started.ok ? started.campaign.runId! : "";

    await control.pause(campaign.id);

    await expect(
      runner.tick({ campaignId: campaign.id, runId, tick: 0 }),
    ).resolves.toEqual({ state: "paused" });
    const messages = await prisma.message.findMany({
      where: { campaignId: campaign.id },
    });
    expect(messages.every((m) => m.status === MessageStatus.PENDING)).toBe(true);
  });
});

describe("cancel", () => {
  it("cancels a PAUSED Campaign", async () => {
    const { control } = setup();
    const campaign = await seedCampaign({ status: CampaignStatus.PAUSED });

    const result = await control.cancel(campaign.id);

    expect(result).toMatchObject({
      ok: true,
      campaign: { id: campaign.id, status: CampaignStatus.CANCELLED },
    });
    expect(await statusOf(campaign.id)).toBe(CampaignStatus.CANCELLED);
  });

  it.each([
    CampaignStatus.DRAFT,
    CampaignStatus.COMPLETED,
    CampaignStatus.CANCELLED,
    CampaignStatus.FAILED,
  ])("is refused from %s without touching the Campaign", async (status) => {
    const { control } = setup();
    const campaign = await seedCampaign({ status });

    const result = await control.cancel(campaign.id);

    expect(result).toEqual({
      ok: false,
      code: "invalid_campaign_state",
      message: `Campaign cannot cancel from ${status}`,
    });
    expect(await statusOf(campaign.id)).toBe(status);
  });

  it("stops a paused run for good: its next tick sees the cancellation and it cannot be resumed", async () => {
    const { control, runner } = setup();
    const campaign = await seedCampaign();
    const started = await control.start(campaign.id);
    const runId = started.ok ? started.campaign.runId! : "";
    await control.pause(campaign.id);

    await control.cancel(campaign.id);

    await expect(
      runner.tick({ campaignId: campaign.id, runId, tick: 0 }),
    ).resolves.toEqual({ state: "cancelled" });
    expect(await control.resume(campaign.id)).toMatchObject({
      ok: false,
      code: "invalid_campaign_state",
    });
  });
});

describe("cancel while running, without a pause", () => {
  it("cancels a RUNNING Campaign in one step, and its next tick sends nothing", async () => {
    const { control, runner } = setup();
    const campaign = await seedCampaign();
    const started = await control.start(campaign.id);
    const runId = started.ok ? started.campaign.runId! : "";
    expect(await statusOf(campaign.id)).toBe(CampaignStatus.RUNNING);

    const result = await control.cancel(campaign.id);

    expect(result).toMatchObject({ ok: true, campaign: { status: CampaignStatus.CANCELLED } });
    // The sender double throws on any send, so a tick that reached it would fail.
    await expect(runner.tick({ campaignId: campaign.id, runId, tick: 0 })).resolves.toEqual({ state: "cancelled" });
    const messages = await prisma.message.findMany({ where: { campaignId: campaign.id } });
    expect(messages.length).toBeGreaterThan(0);
    expect(messages.every((m) => m.status === MessageStatus.PENDING)).toBe(true);
    expect(await control.resume(campaign.id)).toMatchObject({ ok: false, code: "invalid_campaign_state" });
  });

  it("stops a Mensagem a tick had already claimed: it goes back to PENDING and is not sent", async () => {
    const { control, executor } = setup();
    const campaign = await seedCampaign();
    const started = await control.start(campaign.id);
    const runId = started.ok ? started.campaign.runId! : "";
    const claim = await executor.claimNextCampaignMessage(campaign.id, runId);
    expect(claim.state).toBe("claimed");
    const messageId = claim.state === "claimed" ? claim.messageId : "";

    await control.cancel(campaign.id);

    // The sender double throws on any send.
    await expect(executor.sendClaimedCampaignMessage(messageId)).resolves.toMatchObject({
      state: "skipped",
      reason: "campaign_cancelled",
    });
    const message = await prisma.message.findUniqueOrThrow({ where: { id: messageId } });
    expect(message.status).toBe(MessageStatus.PENDING);
    expect(message.sendAttemptedAt).toBeNull();
  });
});

describe.each(["start", "resume", "pause", "cancel"] as const)(
  "%s on an unknown Campaign",
  (action) => {
    it("is refused as not found", async () => {
      const { control } = setup();

      expect(await control[action](randomUUID())).toEqual({
        ok: false,
        code: "campaign_not_found",
        message: "Campaign not found",
      });
    });
  },
);

describe("Número de envio readiness", () => {
  it.each(["start", "resume"] as const)("refuses %s while disconnected and leaves the Envio unchanged", async action => {
    const { control } = setup(GENEROUS_CAPS, false);
    const status = action === "start" ? CampaignStatus.DRAFT : CampaignStatus.PAUSED;
    const campaign = await seedCampaign({ status });
    expect(await control[action](campaign.id)).toMatchObject({ ok: false, code: "number_not_ready", message: expect.stringContaining("Número de envio") });
    expect(await statusOf(campaign.id)).toBe(status);
  });
  it("refuses an Envio bound to a different number", async () => {
    const { control } = setup();
    const campaign = await seedCampaign({ senderPhone: "5511998877665" });
    expect(await control.start(campaign.id)).toMatchObject({ ok: false, code: "number_not_ready" });
    expect(await statusOf(campaign.id)).toBe("DRAFT");
  });
});
