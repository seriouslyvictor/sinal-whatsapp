/**
 * Sending caps: demo safety limits enforced before a campaign is handed off
 * to the in-app runner — on start and on resume alike. Two independent caps:
 *  - per-campaign: how many recipients a single campaign may target
 *  - per-day: how many messages may be sent across all campaigns today, never
 *    above the provider's maximum or the Warm-up's figure (lib/daily-limit.ts)
 */

import { CampaignStatus } from "@prisma/client";

import { resolveDailyLimit, type DailyLimit } from "@/lib/daily-limit";
import type { MessageSenderCapabilities } from "@/lib/message-sender";

export interface SendingCaps {
  perCampaign: number;
  perDay: number;
}

export type SendingCapEvaluation =
  | { allowed: true }
  | { allowed: false; reason: "per_campaign_cap" | "daily_cap"; message: string };

/**
 * What a run is about to spend against the caps.
 *  - recipientCount: every Message in the campaign (per-campaign cap)
 *  - unsentCount: Messages in the campaign not yet sent — what this run will
 *    send. Equals recipientCount on a fresh start, shrinks on resume.
 *  - sentToday: Messages actually sent since local midnight, in any campaign
 *    (this one included, so pausing and resuming can't reset its share)
 *  - inFlightElsewhere: unsent Messages of other RUNNING campaigns, already
 *    committed against today's budget
 */
export interface SendingCapUsage {
  recipientCount: number;
  unsentCount: number;
  sentToday: number;
  inFlightElsewhere: number;
}

type MessageCountWhere = {
  campaignId?: string | { not: string };
  sentAt?: null | { gte: Date };
  campaign?: { status: CampaignStatus };
  status?: { not: "SKIPPED" };
};

export type SendingCapPrisma = {
  message: {
    count(args: { where: MessageCountWhere }): Promise<number>;
  };
  senderNumber: {
    findFirst(args: { where: { active: true }; select: { phone: true } }): Promise<{ phone: string | null } | null>;
  };
  warmUp: {
    findUnique(args: { where: { phone: string } }): Promise<{ startedAt: Date | null } | null>;
  };
};

type LimitOptions = {
  caps?: SendingCaps;
  /** Injected in tests; defaults to the installation's Messaging Provider. */
  capabilities?: Pick<MessageSenderCapabilities, "dailyMaximum" | "warmUp">;
  now?: Date;
};

const DEFAULT_PER_CAMPAIGN_CAP = 60;
const DEFAULT_PER_DAY_CAP = 200;

function startOfLocalDay(now: Date): Date {
  const start = new Date(now);
  start.setHours(0, 0, 0, 0);
  return start;
}

// Parse a positive-integer env var, falling back to the default on missing/invalid.
function parseCap(value: string | undefined, fallback: number): number {
  if (value === undefined || value === "") {
    return fallback;
  }
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed >= 0 ? parsed : fallback;
}

export function getSendingCaps(
  env: Record<string, string | undefined> = process.env,
): SendingCaps {
  return {
    perCampaign: parseCap(env.CAMPAIGN_RECIPIENT_CAP, DEFAULT_PER_CAMPAIGN_CAP),
    perDay: parseCap(env.DAILY_SEND_CAP, DEFAULT_PER_DAY_CAP),
  };
}

/**
 * The daily limit in force today: the lowest of DAILY_SEND_CAP, the provider's
 * maximum and the Warm-up of the active Sender Number's phone, if it has one.
 */
export async function readDailyLimit(
  prisma: SendingCapPrisma,
  options: LimitOptions = {},
): Promise<DailyLimit> {
  const capabilities =
    options.capabilities ?? (await import("@/lib/messaging-provider")).getMessageSender().capabilities;
  let warmUpStartedAt: Date | null = null;
  if (capabilities.warmUp) {
    const active = await prisma.senderNumber.findFirst({ where: { active: true }, select: { phone: true } });
    if (active?.phone) {
      warmUpStartedAt = (await prisma.warmUp.findUnique({ where: { phone: active.phone } }))?.startedAt ?? null;
    }
  }
  return resolveDailyLimit({
    configured: (options.caps ?? getSendingCaps()).perDay,
    capabilities,
    warmUpStartedAt,
    now: options.now ?? new Date(),
  });
}

export async function readSendingCapUsage(
  prisma: SendingCapPrisma,
  campaignId: string,
  now: Date = new Date(),
): Promise<SendingCapUsage> {
  const startOfToday = startOfLocalDay(now);

  const [recipientCount, unsentCount, sentToday, inFlightElsewhere] =
    await Promise.all([
      prisma.message.count({ where: { campaignId } }),
      prisma.message.count({ where: { campaignId, sentAt: null, status: { not: "SKIPPED" } } }),
      prisma.message.count({ where: { sentAt: { gte: startOfToday } } }),
      prisma.message.count({
        where: {
          campaignId: { not: campaignId },
          sentAt: null,
          status: { not: "SKIPPED" },
          campaign: { status: CampaignStatus.RUNNING },
        },
      }),
    ]);

  return { recipientCount, unsentCount, sentToday, inFlightElsewhere };
}

/**
 * The single gate every path into real sending goes through: reads what the
 * campaign would spend and evaluates it against the caps.
 */
export async function checkSendingCaps(
  prisma: SendingCapPrisma,
  campaignId: string,
  options: LimitOptions = {},
): Promise<SendingCapEvaluation> {
  const [usage, dailyLimit] = await Promise.all([
    readSendingCapUsage(prisma, campaignId, options.now),
    readDailyLimit(prisma, options),
  ]);
  return evaluateSendingCaps({
    ...usage,
    caps: { ...(options.caps ?? getSendingCaps()), perDay: dailyLimit.limit },
  });
}

export function evaluateSendingCaps(
  input: SendingCapUsage & { caps: SendingCaps },
): SendingCapEvaluation {
  const { recipientCount, unsentCount, sentToday, inFlightElsewhere, caps } =
    input;

  if (recipientCount > caps.perCampaign) {
    return {
      allowed: false,
      reason: "per_campaign_cap",
      message: `Demo limit: campaigns are capped at ${caps.perCampaign} recipients. This campaign has ${recipientCount}. Trim the recipient list to run it.`,
    };
  }

  if (sentToday + inFlightElsewhere + unsentCount > caps.perDay) {
    const alreadyUsed =
      inFlightElsewhere > 0
        ? `${sentToday} already went out today and ${inFlightElsewhere} more are queued in other running campaigns`
        : `${sentToday} already went out today`;
    const recipients =
      unsentCount < recipientCount
        ? `${unsentCount} remaining recipients`
        : `${unsentCount} recipients`;
    return {
      allowed: false,
      reason: "daily_cap",
      message: `Demo limit: at most ${caps.perDay} messages can be sent per day. ${alreadyUsed}, so this campaign's ${recipients} would exceed the daily cap. Try again tomorrow.`,
    };
  }

  return { allowed: true };
}

export interface DailyBudgetSnapshot {
  dailyLimit: DailyLimit;
  sentToday: number;
  inFlight: number;
  remainingToday: number;
}

/**
 * Snapshot of today's daily sending budget: the daily limit in force, how many
 * messages already went out today, how many unsent messages are queued in
 * RUNNING campaigns, and the remaining budget available for new sends.
 */
export async function readDailyBudgetSnapshot(
  prisma: SendingCapPrisma,
  options: LimitOptions = {},
): Promise<DailyBudgetSnapshot> {
  const now = options.now ?? new Date();
  const startOfToday = startOfLocalDay(now);

  const [dailyLimit, sentToday, inFlight] = await Promise.all([
    readDailyLimit(prisma, { ...options, now }),
    prisma.message.count({ where: { sentAt: { gte: startOfToday } } }),
    prisma.message.count({
      where: { sentAt: null, status: { not: "SKIPPED" }, campaign: { status: CampaignStatus.RUNNING } },
    }),
  ]);

  return {
    dailyLimit,
    sentToday,
    inFlight,
    remainingToday: Math.max(0, dailyLimit.limit - sentToday - inFlight),
  };
}

/**
 * How many more messages today's budget can take before a new Campaign exists:
 * the daily limit in force minus what already went out today and what other RUNNING
 * Campaigns still have queued. Send preparation uses it to flag rows that
 * would not fit; the start/resume gate above still has the final say.
 */
export async function readRemainingDailyBudget(
  prisma: SendingCapPrisma,
  options: LimitOptions = {},
): Promise<number> {
  const snapshot = await readDailyBudgetSnapshot(prisma, options);
  return snapshot.remainingToday;
}
