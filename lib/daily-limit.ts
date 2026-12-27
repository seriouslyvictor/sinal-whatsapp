/**
 * The daily limit in force: the lowest of DAILY_SEND_CAP, the Messaging
 * Provider's daily maximum and the Warm-up's figure for today. Pure and
 * client-safe: no server imports.
 */

/** Ascending steps: `perDay` applies through `throughDay`; after the last step the provider's maximum applies. */
export type WarmUpSchedule = readonly { readonly throughDay: number; readonly perDay: number }[];

export type DailyLimit = {
  /** Lowest of the configured cap and the provider's maximum: what applies once any Warm-up is over. */
  ceiling: number;
  /** What applies today. */
  limit: number;
  /** The Warm-up still running today; null when none is. `endsOn` is its last day, at local midnight. */
  warmUp: { perDay: number; endsOn: Date } | null;
};

const DAY_MS = 24 * 60 * 60 * 1000;

function localDayIndex(date: Date): number {
  return Math.floor(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / DAY_MS);
}

/** Warm-up day number: 1 on the local calendar day of `startedAt`, 2 the next local day, and so on. */
export function warmUpDay(startedAt: Date, now: Date): number {
  return localDayIndex(now) - localDayIndex(startedAt) + 1;
}

export function resolveDailyLimit(input: {
  configured: number;
  capabilities: { dailyMaximum: number | null; warmUp: WarmUpSchedule | null };
  warmUpStartedAt: Date | null;
  now: Date;
}): DailyLimit {
  const { configured, capabilities, warmUpStartedAt, now } = input;
  const ceiling = Math.min(configured, capabilities.dailyMaximum ?? Infinity);
  const schedule = capabilities.warmUp;
  if (!schedule?.length || !warmUpStartedAt) return { ceiling, limit: ceiling, warmUp: null };

  const today = warmUpDay(warmUpStartedAt, now);
  const step = schedule.find((entry) => today <= entry.throughDay);
  if (!step) return { ceiling, limit: ceiling, warmUp: null };

  const lastDay = schedule[schedule.length - 1].throughDay;
  const endsOn = new Date(warmUpStartedAt.getFullYear(), warmUpStartedAt.getMonth(), warmUpStartedAt.getDate() + lastDay - 1);
  return { ceiling, limit: Math.min(ceiling, step.perDay), warmUp: { perDay: step.perDay, endsOn } };
}

/** The startup warning when an explicit DAILY_SEND_CAP is above the provider's maximum; null otherwise. */
export function dailyCapWarning(
  env: Record<string, string | undefined>,
  dailyMaximum: number | null,
): string | null {
  const raw = env.DAILY_SEND_CAP;
  if (raw === undefined || raw === "" || dailyMaximum === null) return null;
  const configured = Number(raw);
  if (!Number.isInteger(configured) || configured <= dailyMaximum) return null;
  return `DAILY_SEND_CAP=${configured} is above the messaging provider's daily maximum of ${dailyMaximum}; using ${dailyMaximum}.`;
}
