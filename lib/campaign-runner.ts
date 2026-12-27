import { randomUUID } from "node:crypto";

import type { CampaignObserver } from "@/lib/campaign-observability";
import { createDefaultCampaignObserver } from "@/lib/campaign-observability-runtime";
import type { CampaignClaim, SendClaimedHooks } from "@/lib/campaign-executor";
import type { Pacing } from "@/lib/pacing";
import { getMessageSender } from "@/lib/messaging-provider";
import {
  CampaignExecutionError,
  claimNextCampaignMessage,
  failCampaignExecution,
  initializeCampaignExecution,
  pauseCampaignExecution,
  recoverCampaignExecution,
  sendClaimedCampaignMessage,
} from "@/lib/campaign-executor";

export type CampaignTick = {
  campaignId: string;
  runId: string;
  tick: number;
};

export interface CampaignTickQueue {
  enqueue(tick: CampaignTick, delaySeconds: number): Promise<void>;
}

export interface CampaignRunnerExecutor {
  initialize(campaignId: string, runId: string): Promise<unknown>;
  recover(campaignId: string, staleRunId: string, runId: string): Promise<boolean>;
  claim(campaignId: string, runId: string): Promise<CampaignClaim>;
  send(
    messageId: string,
    hooks?: SendClaimedHooks,
  ): Promise<{
    state: string;
    providerMessageId?: string | null;
  }>;
  fail(
    target: { campaignId?: string; runId: string },
    errorMessage: string,
  ): Promise<unknown>;
  /** Pauses the run's Campaign: the Número de envio dropped, and Continuar resumes once it is paired again. */
  pause(target: { campaignId: string; runId: string }): Promise<unknown>;
}

type CampaignRunnerDependencies = {
  executor: CampaignRunnerExecutor;
  queue: CampaignTickQueue;
  /** The active provider's pacing: how long to wait between sends. */
  pacing: Pacing;
  observer?: Pick<CampaignObserver, "record">;
  generateRunId?: () => string;
  now?: () => number;
};

const NOOP_OBSERVER: Pick<CampaignObserver, "record"> = {
  async record() {},
};

class CampaignRunnerTickError extends Error {
  constructor(
    error: unknown,
    readonly messageId: string,
  ) {
    super(error instanceof Error ? error.message : "Unknown campaign runner error", {
      cause: error,
    });
    this.name = "CampaignRunnerTickError";
    this.stack = error instanceof Error ? error.stack : this.stack;
  }
}

export function createCampaignRunner({
  executor,
  queue,
  pacing,
  observer = NOOP_OBSERVER,
  generateRunId = randomUUID,
  now = Date.now,
}: CampaignRunnerDependencies) {
  function durationSince(startedAt: number) {
    return Math.max(0, now() - startedAt);
  }

  async function recordFailure(
    job: CampaignTick,
    error: unknown,
    attempt: number,
  ) {
    const messageId =
      error instanceof CampaignRunnerTickError ? error.messageId : undefined;
    await observer.record({
      runId: job.runId,
      campaignId: job.campaignId,
      ...(messageId ? { messageId } : {}),
      tick: job.tick,
      event: "run_failed",
      state: "failed",
      durationMs: 0,
      level: "error",
      message: "Campaign run failed",
      data: {
        attempt,
        stack:
          error instanceof Error
            ? (error.stack ?? error.message)
            : String(error),
      },
    });
  }

  async function start(campaignId: string) {
    const runId = generateRunId();
    const firstTick = { campaignId, runId, tick: 0 };
    const runStartedAt = now();

    try {
      const initializeStartedAt = now();
      await executor.initialize(campaignId, runId);
      await observer.record({
        runId,
        campaignId,
        tick: 0,
        event: "initialized",
        state: "running",
        durationMs: durationSince(initializeStartedAt),
        level: "info",
        message: "Campaign initialized",
      });
      await queue.enqueue(firstTick, 0);
      await observer.record({
        runId,
        campaignId,
        tick: 0,
        event: "run_started",
        state: "running",
        durationMs: durationSince(runStartedAt),
        level: "info",
        message: "Campaign run started",
      });
    } catch (error) {
      await recordFailure(firstTick, error, 1);
      await executor.fail(
        { campaignId, runId },
        error instanceof Error ? error.message : "Campaign enqueue failed",
      );
      throw error;
    }

    return { campaignId, runId };
  }

  /**
   * Gives a RUNNING Campaign whose run has no step left a fresh run (the
   * recovery job decides that). The new runId stops any leftover step of the
   * stale run, so only one chain ever sends.
   */
  async function recover(campaignId: string, staleRunId: string) {
    const runId = generateRunId();
    if (!(await executor.recover(campaignId, staleRunId, runId))) return { recovered: false as const };
    await observer.record({
      runId,
      campaignId,
      tick: 0,
      event: "run_recovered",
      state: "running",
      durationMs: 0,
      level: "warn",
      message: "Campaign run had no step scheduled; started a fresh run",
      data: { previousRunId: staleRunId },
    });
    await queue.enqueue({ campaignId, runId, tick: 0 }, 0);
    return { recovered: true as const, runId };
  }

  async function tick(job: CampaignTick, attempt = 1) {
    const claimStartedAt = now();
    const claim = await executor.claim(job.campaignId, job.runId);
    const messageId = claim.state === "claimed" ? claim.messageId : undefined;
    await observer.record({
      runId: job.runId,
      campaignId: job.campaignId,
      ...(messageId ? { messageId } : {}),
      tick: job.tick,
      event: "tick_claimed",
      state: claim.state,
      durationMs: durationSince(claimStartedAt),
      level: "info",
      message: "Campaign tick claimed",
    });

    if (claim.state === "claimed") {
      try {
        await observer.record({
          runId: job.runId,
          campaignId: job.campaignId,
          messageId: claim.messageId,
          tick: job.tick,
          event: "send_attempted",
          state: "queued",
          durationMs: 0,
          level: "info",
          message: "Campaign Message send attempted",
        });
        const sendStartedAt = now();
        let sendResult: Awaited<ReturnType<CampaignRunnerExecutor["send"]>>;
        try {
          sendResult = await executor.send(claim.messageId, {
            // Recorded as it happens, so it survives a send that then fails.
            onTypingFailed: (typingError) =>
              observer.record({
                runId: job.runId,
                campaignId: job.campaignId,
                messageId: claim.messageId,
                tick: job.tick,
                event: "typing_failed",
                state: "queued",
                durationMs: 0,
                level: "warn",
                message: "Typing indicator failed; the Message was still sent",
                data: { error: typingError },
              }),
          });
        } catch (error) {
          await observer.record({
            runId: job.runId,
            campaignId: job.campaignId,
            messageId: claim.messageId,
            tick: job.tick,
            event: "send_result",
            state: "failed",
            durationMs: durationSince(sendStartedAt),
            level: "error",
            message: "Campaign Message send failed",
            data: {
              attempt,
              stack:
                error instanceof Error
                  ? (error.stack ?? error.message)
                  : String(error),
            },
          });
          throw error;
        }
        await observer.record({
          runId: job.runId,
          campaignId: job.campaignId,
          messageId: claim.messageId,
          tick: job.tick,
          event: "send_result",
          state: sendResult.state,
          durationMs: durationSince(sendStartedAt),
          // A refused Message is Não entregue, but the run goes on.
          ...(sendResult.state === "refused"
            ? { level: "warn" as const, message: "Campaign Message refused by the provider" }
            : { level: "info" as const, message: "Campaign Message send completed" }),
          data: {
            ...(sendResult.providerMessageId
              ? { providerMessageId: sendResult.providerMessageId }
              : {}),
          },
        });
        // The shared per-number gate decides the real wait (a random gap within the
        // Pacing range, reserved at claim); the next tick comes back no sooner than the minimum.
        const waitSeconds = pacing.minGapSeconds;
        await queue.enqueue({ ...job, tick: job.tick + 1 }, waitSeconds);
        await observer.record({
          runId: job.runId,
          campaignId: job.campaignId,
          messageId: claim.messageId,
          tick: job.tick,
          event: "wait_scheduled",
          state: "waiting",
          durationMs: 0,
          level: "info",
          message: "Campaign next tick scheduled",
          data: {
            reason: "pacing",
            waitSeconds,
          },
        });
      } catch (error) {
        throw new CampaignRunnerTickError(error, claim.messageId);
      }
    } else if (claim.state === "waiting") {
      if (claim.reason === "retry_delay") {
        await observer.record({
          runId: job.runId,
          campaignId: job.campaignId,
          tick: job.tick,
          event: "retry_scheduled",
          state: "waiting",
          durationMs: 0,
          level: "info",
          message: "Campaign Message retry scheduled",
          data: {
            attempt,
            reason: claim.reason,
            waitSeconds: claim.waitSeconds,
          },
        });
      }
      await queue.enqueue(
        { ...job, tick: job.tick + 1 },
        claim.waitSeconds,
      );
      await observer.record({
        runId: job.runId,
        campaignId: job.campaignId,
        tick: job.tick,
        event: "wait_scheduled",
        state: "waiting",
        durationMs: 0,
        level: "info",
        message: "Campaign next tick scheduled",
        data: {
          reason: claim.reason,
          waitSeconds: claim.waitSeconds,
        },
      });
    } else if (claim.state === "paused") {
      await observer.record({
        runId: job.runId,
        campaignId: job.campaignId,
        tick: job.tick,
        event: "pause_detected",
        state: "paused",
        durationMs: 0,
        level: "info",
        message: "Campaign pause detected",
      });
    } else if (claim.state === "cancelled") {
      await observer.record({
        runId: job.runId,
        campaignId: job.campaignId,
        tick: job.tick,
        event: "cancel_detected",
        state: "cancelled",
        durationMs: 0,
        level: "info",
        message: "Campaign cancellation detected",
      });
    } else if (claim.state === "completed") {
      await observer.record({
        runId: job.runId,
        campaignId: job.campaignId,
        tick: job.tick,
        event: "run_completed",
        state: "completed",
        durationMs: 0,
        level: "info",
        message: "Campaign run completed",
      });
    }

    return { state: claim.state };
  }

  async function handleTick(job: CampaignTick, attempt = 1) {
    try {
      return await tick(job, attempt);
    } catch (error) {
      const cause = error instanceof CampaignRunnerTickError ? error.cause : error;
      if (cause instanceof CampaignExecutionError && cause.code === "sender_disconnected") {
        // The number dropped (WhatsApp logged it out, or the provider is out of reach).
        // Not the Envio's failure: it waits, PAUSED, for the number to be paired again.
        await executor.pause({ campaignId: job.campaignId, runId: job.runId });
        await observer.record({
          runId: job.runId,
          campaignId: job.campaignId,
          ...(error instanceof CampaignRunnerTickError ? { messageId: error.messageId } : {}),
          tick: job.tick,
          event: "run_paused",
          state: "paused",
          durationMs: 0,
          level: "warn",
          message: "Campaign paused: the Número de envio is disconnected",
          data: { reason: cause.code, error: cause.message },
        });
        return { state: "paused" as const };
      }
      const errorMessage =
        error instanceof Error ? error.message : "Unknown campaign runner error";
      await recordFailure(job, error, attempt);
      await executor.fail(
        { campaignId: job.campaignId, runId: job.runId },
        errorMessage,
      );
      throw error;
    }
  }

  return { start, recover, tick, handleTick };
}

export function createDefaultCampaignRunner(queue: CampaignTickQueue) {
  return createCampaignRunner({
    queue,
    // Read here, at worker startup, so a bad MESSAGING_PROVIDER fails before any send.
    pacing: getMessageSender().capabilities.pacing,
    observer: createDefaultCampaignObserver(),
    executor: {
      initialize: initializeCampaignExecution,
      recover: recoverCampaignExecution,
      claim: claimNextCampaignMessage,
      send: sendClaimedCampaignMessage,
      fail: failCampaignExecution,
      pause: pauseCampaignExecution,
    },
  });
}
