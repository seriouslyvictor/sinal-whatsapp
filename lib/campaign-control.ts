/**
 * Campaign control: the one way to start, resume, pause or cancel a Campaign.
 *
 * It owns which transitions are legal (lib/campaign-transitions.ts) and gates
 * every path into real sending on the Sending Cap, so an endpoint only parses
 * its request and maps the result to HTTP. An illegal action is refused the
 * same way whichever endpoint asked for it.
 *
 * Pause and cancel only move Campaign status: the runner's next tick claims
 * the Campaign, sees the new status and ends the tick chain on its own.
 */

import type { CampaignStatus, PrismaClient } from "@prisma/client";

import { CampaignExecutionError } from "@/lib/campaign-executor";
import { getCampaignTickQueue } from "@/lib/campaign-queue";
import { createDefaultCampaignRunner } from "@/lib/campaign-runner";
import {
  CAMPAIGN_TRANSITIONS,
  illegalCampaignTransitionMessage,
  isLegalCampaignTransition,
  type CampaignAction,
} from "@/lib/campaign-transitions";
import { getPrisma } from "@/lib/prisma";
import { checkSendingCaps, type SendingCaps } from "@/lib/sending-caps";
import { getSenderNumbers } from "@/lib/sender-number-runtime";
import type { SenderNumbers } from "@/lib/sender-numbers";
import { SenderConnectionError } from "@/lib/sender-connection-adapter";

export type CampaignControlDatabase = Pick<PrismaClient, "campaign" | "message" | "senderNumber" | "warmUp">;

/**
 * Dependencies are read on every call, never at construction, so the default
 * wiring only opens a Redis connection when a Campaign actually starts.
 */
export type CampaignControlDependencies = {
  readonly database: CampaignControlDatabase;
  readonly runner: { start(campaignId: string): Promise<{ runId: string }> };
  /** Defaults to the caps configured in the environment. */
  readonly caps?: SendingCaps;
  readonly now?: () => Date;
  readonly senderNumbers: Pick<SenderNumbers, "assertReady">;
};

const CONTROLLED_CAMPAIGN_FIELDS = {
  id: true,
  name: true,
  status: true,
  runId: true,
  startedAt: true,
  senderNumberId: true,
  senderPhone: true,
} as const;

export type ControlledCampaign = {
  id: string;
  name: string;
  status: CampaignStatus;
  runId: string | null;
  startedAt: Date | null;
};

export type CampaignControlRefusalCode =
  | "campaign_not_found"
  | "invalid_campaign_state"
  | "sending_cap_exceeded"
  | "number_not_ready"
  | "no_pending_messages";

export type CampaignControlResult =
  | { ok: true; campaign: ControlledCampaign }
  | { ok: false; code: CampaignControlRefusalCode; message: string };

// Refusals the executor can raise while initializing a run, after this module
// has already let the Campaign through (e.g. a concurrent start won the lock).
const INITIALIZE_REFUSALS: readonly CampaignControlRefusalCode[] = [
  "campaign_not_found",
  "invalid_campaign_state",
  "no_pending_messages",
];

function isInitializeRefusal(
  code: string,
): code is CampaignControlRefusalCode {
  return (INITIALIZE_REFUSALS as readonly string[]).includes(code);
}

const NOT_FOUND = {
  ok: false,
  code: "campaign_not_found",
  message: "Campaign not found",
} as const;

function illegal(
  action: CampaignAction,
  status: CampaignStatus,
): CampaignControlResult {
  return {
    ok: false,
    code: "invalid_campaign_state",
    message: illegalCampaignTransitionMessage(action, status),
  };
}

export function createCampaignControl(dependencies: CampaignControlDependencies) {
  function findCampaign(campaignId: string) {
    return dependencies.database.campaign.findUnique({
      where: { id: campaignId },
      select: CONTROLLED_CAMPAIGN_FIELDS,
    });
  }

  async function enterSending(
    action: "start" | "resume",
    campaignId: string,
  ): Promise<CampaignControlResult> {
    const campaign = await findCampaign(campaignId);
    if (!campaign) {
      return NOT_FOUND;
    }
    if (!isLegalCampaignTransition(action, campaign.status)) {
      return illegal(action, campaign.status);
    }

    const decision = await checkSendingCaps(dependencies.database, campaignId, {
      caps: dependencies.caps,
      now: dependencies.now?.(),
    });
    if (!decision.allowed) {
      return { ok: false, code: "sending_cap_exceeded", message: decision.message };
    }

    try { await dependencies.senderNumbers.assertReady({ id: campaign.senderNumberId, phone: campaign.senderPhone }); }
    catch (error) {
      if (error instanceof SenderConnectionError) return { ok: false, code: "number_not_ready", message: error.message };
      throw error;
    }

    let runId: string;
    try {
      ({ runId } = await dependencies.runner.start(campaignId));
    } catch (error) {
      if (
        error instanceof CampaignExecutionError &&
        isInitializeRefusal(error.code)
      ) {
        return { ok: false, code: error.code, message: error.message };
      }
      throw error;
    }

    const started = await findCampaign(campaignId);
    return started ? { ok: true, campaign: { ...started, runId } } : NOT_FOUND;
  }

  async function moveStatus(
    action: "pause" | "cancel",
    campaignId: string,
  ): Promise<CampaignControlResult> {
    const { from, to } = CAMPAIGN_TRANSITIONS[action];
    // Conditional on the current status, so a Campaign the runner completes
    // or fails concurrently is refused rather than overwritten.
    const { count } = await dependencies.database.campaign.updateMany({
      where: { id: campaignId, status: { in: [...from] } },
      data: { status: to },
    });

    const campaign = await findCampaign(campaignId);
    if (!campaign) {
      return NOT_FOUND;
    }
    return count === 1 ? { ok: true, campaign } : illegal(action, campaign.status);
  }

  return {
    start: (campaignId: string) => enterSending("start", campaignId),
    resume: (campaignId: string) => enterSending("resume", campaignId),
    pause: (campaignId: string) => moveStatus("pause", campaignId),
    cancel: (campaignId: string) => moveStatus("cancel", campaignId),
  };
}

export type CampaignControl = ReturnType<typeof createCampaignControl>;

export function createDefaultCampaignControl(): CampaignControl {
  return createCampaignControl({
    get database() {
      return getPrisma();
    },
    get runner() {
      return createDefaultCampaignRunner(getCampaignTickQueue());
    },
    get senderNumbers() { return getSenderNumbers(); },
  });
}
