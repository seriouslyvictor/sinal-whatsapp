import { CampaignStatus, type PrismaClient } from "@prisma/client";
import type { Job, JobType } from "bullmq";

import type { CampaignTick } from "@/lib/campaign-runner";

/** Every state in which a step will still run, or is running now. */
const LIVE_STATES: JobType[] = ["active", "waiting", "delayed", "prioritized", "paused", "waiting-children"];

/** How often the worker looks for an Envio left in Enviando with nothing scheduled. */
export const RECOVERY_INTERVAL_MS = 5 * 60_000;

type RecoveryDependencies = {
  readonly database: Pick<PrismaClient, "campaign">;
  readonly queue: { getJobs(types: JobType[]): Promise<(Job<CampaignTick> | undefined)[]> };
  readonly runner: { recover(campaignId: string, staleRunId: string): Promise<{ recovered: boolean }> };
};

/**
 * A run is a chain of steps, each scheduling the next. When the chain breaks
 * (Redis lost, a failure the run could not record), the Envio stays RUNNING
 * with nothing left to move it. This finds those Envios and gives each a fresh
 * run. Returns the ids it recovered.
 */
export async function recoverStuckEnvios({ database, queue, runner }: RecoveryDependencies): Promise<string[]> {
  const running = await database.campaign.findMany({
    where: { status: CampaignStatus.RUNNING, runId: { not: null } },
    select: { id: true, runId: true },
  });
  if (running.length === 0) return [];

  const liveRuns = new Set(
    (await queue.getJobs(LIVE_STATES)).flatMap((job) => (job ? [`${job.data.campaignId}:${job.data.runId}`] : [])),
  );
  const recovered: string[] = [];
  for (const { id, runId } of running) {
    if (!runId || liveRuns.has(`${id}:${runId}`)) continue;
    if ((await runner.recover(id, runId)).recovered) recovered.push(id);
  }
  return recovered;
}

/** Runs the recovery now and then every `intervalMs`; returns a stop function. */
export function startStuckEnvioRecovery(
  dependencies: RecoveryDependencies,
  intervalMs = RECOVERY_INTERVAL_MS,
): () => void {
  let running = false;
  const pass = async () => {
    if (running) return;
    running = true;
    try {
      const recovered = await recoverStuckEnvios(dependencies);
      if (recovered.length > 0) console.warn("Recovered Envios left in Enviando with nothing scheduled", { campaignIds: recovered });
    } catch (error) {
      console.error("Stuck Envio recovery failed", error);
    } finally {
      running = false;
    }
  };
  void pass();
  const timer = setInterval(() => void pass(), intervalMs);
  return () => clearInterval(timer);
}
