/**
 * Decides when the tracking page celebrates. `justCompleted(previous, next)` is true only when a
 * status we already saw changes to COMPLETED; the first load (previous undefined) never celebrates.
 */

import type { CampaignStatusType } from "@/types/campaign";

export function justCompleted(previous: CampaignStatusType | undefined, next: CampaignStatusType): boolean {
  return previous !== undefined && previous !== "COMPLETED" && next === "COMPLETED";
}
