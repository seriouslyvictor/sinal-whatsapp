import { randomUUID } from "node:crypto";

import { CampaignStatus, MessageStatus } from "@prisma/client";
import { Queue } from "bullmq";
import fc from "fast-check";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { createCampaignControl } from "@/lib/campaign-control";
import { createCampaignExecutor } from "@/lib/campaign-executor";
import { createCampaignTickQueue, getRedisConnection } from "@/lib/campaign-queue";
import { recoverStuckEnvios } from "@/lib/campaign-recovery";
import { createCampaignRunner, type CampaignTick } from "@/lib/campaign-runner";
import { createCampaignWorker } from "@/lib/campaign-worker";
import { EvolutionAPIError } from "@/lib/evolution-api";
import { EVOLUTION_CAPABILITIES } from "@/lib/evolution-capabilities";
import { createVerifiedConnection, MessageNotSentError, MessageSenderConnectionError, RecipientUnreachableError, type MessageSender } from "@/lib/message-sender";
import {
  ensureFixtureSenderNumber,
  ensureFixtureTemplateId,
  FIXTURE_CREATED_BY,
  fixtureSenderNumbers,
} from "@/lib/test-support/campaign-fixtures";
import { createTestPrismaClient } from "@/lib/test-support/test-prisma";

// The model-based test of the Envio run (CODING_STANDARDS.md, "Stateful flows
// get a model-based test"). fast-check draws an Envio, a script of provider
// answers per Recipient, and a sequence of operator actions and faults; each
// sequence plays through the real control, runner, executor and worker on a
// real Postgres and Redis. Only the provider is doubled, answering the way the
// Evolution sender does (lib/evolution-message-sender.integration.test.ts).
//
// Safety, checked whenever the worker is idle: no Recipient is sent twice, and
// the Envio's counters match its Messages. Liveness: an Envio is never left
// RUNNING with nothing scheduled once recovery has run, it is FAILED only after
// a failure the operator can act on (never because WhatsApp logged the Número
// de envio out: that pauses it), and pressing Continuar / Tentar novamente,
// after pairing the number again, always brings it to COMPLETED.
const prisma = createTestPrismaClient("campaign-run.model");
// No gap on the Número de envio, but the runner waits 100 ms between steps, so a
// step sits in the queue between sends, as it does for 20-40 s in production.
const NO_GAP = { minGapSeconds: 0, maxGapSeconds: 0 };
const STEP_GAP = { minGapSeconds: 0.1, maxGapSeconds: 0.1 };
const LIVE_STATES = ["active", "waiting", "delayed", "prioritized"] as const;

/** One provider answer to a send. "error" and "temporary" stop the run; the last answer in a script is final. */
type Answer = "ok" | "unreachable" | "error" | "temporary";
type Script = { failures: ("error" | "temporary")[]; final: "ok" | "unreachable" };

const scriptArbitrary: fc.Arbitrary<Script> = fc.record({
  failures: fc.array(fc.constantFrom("error" as const, "temporary" as const), { maxLength: 2 }),
  final: fc.constantFrom("ok" as const, "ok" as const, "unreachable" as const),
});

// --- the system under test, shared by every run --------------------------------

const bullQueue = new Queue<CampaignTick>(`campaign-model-${randomUUID()}`, { connection: getRedisConnection() });
const createdCampaignIds: string[] = [];

/** What the provider double has done in the current run. */
const provider = {
  scripts: new Map<string, Script>(),
  attempts: new Map<string, number>(),
  delivered: new Map<string, number>(),
  /** Whether an answer that stops the run was given since the operator last (re)started the Envio. */
  stoppedSinceStart: false,
  /** Whether the Número de envio is paired; WhatsApp can log it out at any moment. */
  connected: true,
  reset(scripts: Map<string, Script>) {
    this.scripts = scripts;
    this.attempts = new Map();
    this.delivered = new Map();
    this.stoppedSinceStart = false;
    this.connected = true;
  },
  answer(phone: string): Answer {
    const script = this.scripts.get(phone);
    if (!script) throw new Error(`no script for ${phone}`);
    const attempt = this.attempts.get(phone) ?? 0;
    this.attempts.set(phone, attempt + 1);
    return script.failures[attempt] ?? script.final;
  },
};

const sender: MessageSender = {
  capabilities: { ...EVOLUTION_CAPABILITIES, pacing: NO_GAP, typingIndicator: false },
  async assertConnection() {
    if (!provider.connected) throw new MessageSenderConnectionError("Conecte o Número de envio antes de criar ou iniciar um Envio.");
    return createVerifiedConnection();
  },
  async send({ recipient, recordSendAttempt, providerMessageId }) {
    // Checked again, as the Evolution sender does: the logout can land between the check and the send.
    if (!provider.connected) throw new MessageSenderConnectionError("Conecte o Número de envio antes de criar ou iniciar um Envio.");
    const id = providerMessageId ?? `3EB0${randomUUID().replace(/-/g, "").slice(0, 18).toUpperCase()}`;
    if (!providerMessageId) await recordSendAttempt(id);
    switch (provider.answer(recipient)) {
      case "unreachable":
        throw new RecipientUnreachableError();
      case "error":
        provider.stoppedSinceStart = true;
        throw new EvolutionAPIError(500, JSON.stringify({ error: "internal error" }));
      case "temporary":
        provider.stoppedSinceStart = true;
        throw new MessageNotSentError("Meta 130429: Rate limit hit", true);
      case "ok":
        provider.delivered.set(recipient, (provider.delivered.get(recipient) ?? 0) + 1);
        return id;
    }
  },
};

const executor = createCampaignExecutor({ database: prisma, sender });
const runner = createCampaignRunner({
  queue: createCampaignTickQueue(bullQueue),
  pacing: STEP_GAP,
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
  database: prisma,
  runner,
  senderNumbers: fixtureSenderNumbers(prisma),
  caps: { perCampaign: 1_000, perDay: 1_000_000 },
});
// A Worker reports Redis trouble as an "error" event, and with no listener Node
// throws it; worker/campaign-worker.ts listens, so the test's workers do too.
// RestartWorker closes a worker while a step may still be finishing, which
// closes the connection under it: that error is the fault this test injects.
// Any other worker error fails the run.
const workerErrors: Error[] = [];
const startWorker = () => {
  const started = createCampaignWorker({ queueName: bullQueue.name, connection: getRedisConnection(), processor: runner.handleTick });
  started.on("error", (error) => {
    if (error.message !== "Connection is closed.") workerErrors.push(error);
  });
  return started;
};
let worker = startWorker();

const recover = () => recoverStuckEnvios({ database: prisma, queue: bullQueue, runner });

async function liveSteps() {
  const counts = await bullQueue.getJobCounts(...LIVE_STATES);
  return LIVE_STATES.reduce((sum, state) => sum + (counts[state] ?? 0), 0);
}

/** Waits until the worker has nothing left to do: no live step, twice in a row. */
async function settle() {
  let quiet = 0;
  for (let poll = 0; poll < 400 && quiet < 2; poll += 1) {
    quiet = (await liveSteps()) === 0 ? quiet + 1 : 0;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  if (quiet < 2) throw new Error("the worker never went idle");
}

const envioOf = (id: string) => prisma.campaign.findUniqueOrThrow({ where: { id } });
const messagesOf = (campaignId: string) => prisma.message.findMany({ where: { campaignId } });

/** Safety, and liveness while the worker is idle. */
async function checkIdleEnvio(id: string) {
  // Liveness: recovery leaves no Envio RUNNING with nothing scheduled.
  for (let pass = 0; (await envioOf(id)).status === CampaignStatus.RUNNING; pass += 1) {
    if (pass === 3) throw new Error("the Envio stays RUNNING with nothing scheduled, even after recovery");
    expect(await recover()).toContain(id);
    await settle();
  }

  const envio = await envioOf(id);
  const messages = await messagesOf(id);
  // Safety: nobody receives the notice twice.
  for (const [phone, times] of provider.delivered) expect(times, `${phone} received the notice ${times} times`).toBeLessThanOrEqual(1);
  // Safety: the counters match the Messages.
  expect(envio.sentCount).toBe(messages.filter((message) => message.status === MessageStatus.SENT).length);
  expect(envio.failedCount).toBe(messages.filter((message) => message.status === MessageStatus.FAILED).length);
  // Liveness: a FAILED Envio failed for a reason the operator can act on, not
  // because one Recipient can't be reached.
  if (envio.status === CampaignStatus.FAILED) expect(provider.stoppedSinceStart, "the Envio FAILED without a failure that stops a run").toBe(true);
  // Liveness: with the number logged out, nothing is left RUNNING; the Envio waits, PAUSED, for Continuar.
  if (!provider.connected) expect(envio.status).not.toBe(CampaignStatus.RUNNING);
}

// --- the operator's actions and the faults --------------------------------------

type Real = { envioId: string };
type Model = Record<string, never>;

class Continue implements fc.AsyncCommand<Model, Real> {
  check = () => true;
  async run(_model: Model, real: Real) {
    // Control refuses to start without a paired number (number_not_ready, campaign-control tests).
    if (!provider.connected) return;
    // Enviar, Continuar and Tentar novamente all enter sending; a refused one changes nothing.
    if ((await control.start(real.envioId)).ok) provider.stoppedSinceStart = false;
  }
  toString = () => "Continuar";
}

class LogOut implements fc.AsyncCommand<Model, Real> {
  check = () => true;
  async run() {
    // As on 2026-11-10: WhatsApp unlinks the device in the middle of the run.
    provider.connected = false;
  }
  toString = () => "WhatsApp logs the number out";
}

class PairAgain implements fc.AsyncCommand<Model, Real> {
  check = () => true;
  async run() {
    provider.connected = true;
  }
  toString = () => "pair the number again";
}

class Pause implements fc.AsyncCommand<Model, Real> {
  check = () => true;
  async run(_model: Model, real: Real) {
    await control.pause(real.envioId);
  }
  toString = () => "Pausar";
}

class Cancel implements fc.AsyncCommand<Model, Real> {
  check = () => true;
  async run(_model: Model, real: Real) {
    await control.cancel(real.envioId);
  }
  toString = () => "Cancelar";
}

class LoseQueuedSteps implements fc.AsyncCommand<Model, Real> {
  check = () => true;
  async run() {
    // As when the worker lost Redis: the next step, waiting between two sends, is gone.
    for (let poll = 0; poll < 40 && (await bullQueue.getDelayedCount()) === 0; poll += 1) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    await bullQueue.drain(true);
  }
  toString = () => "lose queued steps";
}

class RestartWorker implements fc.AsyncCommand<Model, Real> {
  check = () => true;
  async run() {
    await worker.close();
    worker = startWorker();
    // A real worker process is up before anything else can restart it; closing
    // one still connecting leaves ioredis rejecting a command nobody awaits.
    await worker.waitUntilReady();
  }
  toString = () => "restart worker";
}

class Idle implements fc.AsyncCommand<Model, Real> {
  check = () => true;
  async run(_model: Model, real: Real) {
    await settle();
    await checkIdleEnvio(real.envioId);
  }
  toString = () => "wait until idle";
}

const commands = fc.commands(
  [
    fc.constant(new Continue()),
    fc.constant(new LogOut()),
    fc.constant(new PairAgain()),
    fc.constant(new Pause()),
    fc.constant(new Cancel()),
    fc.constant(new LoseQueuedSteps()),
    fc.constant(new RestartWorker()),
    fc.constant(new Idle()),
  ],
  { maxCommands: 8 },
);

async function seedEnvio(scripts: Map<string, Script>) {
  const campaign = await prisma.campaign.create({
    data: {
      name: "Model test",
      senderNumberId: await ensureFixtureSenderNumber(prisma),
      senderPhone: "5511987654300",
      templateId: await ensureFixtureTemplateId(prisma),
      createdBy: FIXTURE_CREATED_BY,
      totalContacts: scripts.size,
      autoRetry: true,
      maxRetries: 3,
      retryDelay: 0,
    },
  });
  createdCampaignIds.push(campaign.id);
  for (const [index, phone] of [...scripts.keys()].entries()) {
    await prisma.message.create({
      data: { campaignId: campaign.id, phone, renderedMessage: `Olá ${index}`, createdAt: new Date(Date.UTC(2026, 0, 1, 0, 0, index)) },
    });
  }
  return campaign.id;
}

let runNumber = 0;

beforeAll(async () => {
  await prisma.$connect();
});

afterAll(async () => {
  await worker.close(true);
  await bullQueue.obliterate({ force: true });
  await bullQueue.close();
  await prisma.campaign.deleteMany({ where: { id: { in: createdCampaignIds } } });
  // Other files run the shared Número de envio on a fake clock; leave its slot free.
  await prisma.senderNumber.updateMany({ data: { nextSendAt: null } });
  await prisma.$disconnect();
});

describe("the Envio run, as a model", () => {
  it("stays safe under any mix of answers, operator actions and faults, and always completes", async () => {
    await fc.assert(
      fc.asyncProperty(fc.array(scriptArbitrary, { minLength: 1, maxLength: 4 }), commands, async (recipientScripts, actions) => {
        runNumber += 1;
        const scripts = new Map(recipientScripts.map((script, index) => [`55119${String(runNumber).padStart(4, "0")}${String(index).padStart(4, "0")}`, script]));
        provider.reset(scripts);
        await bullQueue.drain(true);
        const envioId = await seedEnvio(scripts);

        expect((await control.start(envioId)).ok).toBe(true);
        await fc.asyncModelRun(() => ({ model: {}, real: { envioId } }), actions);

        // The operator keeps pressing Continuar / Tentar novamente until the Envio ends.
        for (let press = 0; ; press += 1) {
          await settle();
          await checkIdleEnvio(envioId);
          const { status } = await envioOf(envioId);
          if (status === CampaignStatus.COMPLETED || status === CampaignStatus.CANCELLED) break;
          if (press === 10) throw new Error(`the Envio never completed; it is ${status}`);
          await new PairAgain().run();
          await new Continue().run({}, { envioId });
        }

        expect(workerErrors).toEqual([]);
        const envio = await envioOf(envioId);
        const messages = await messagesOf(envioId);
        if (envio.status === CampaignStatus.CANCELLED) return;
        // Every Recipient got exactly what their final answer allows.
        for (const message of messages) {
          const script = scripts.get(message.phone)!;
          if (script.final === "ok") {
            expect(message.status).toBe(MessageStatus.SENT);
            expect(provider.delivered.get(message.phone)).toBe(1);
          } else {
            expect(message).toMatchObject({ status: MessageStatus.FAILED, recipientUnreachable: true });
            expect(provider.delivered.get(message.phone)).toBeUndefined();
          }
        }
      }),
      { numRuns: 30 },
    );
  }, 600_000);
});
