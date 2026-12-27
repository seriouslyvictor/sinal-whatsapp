/**
 * POST /api/campaigns/[id]/pause - Pause a running Campaign
 *
 * Only Campaign status changes here; the runner's next tick sees it and stops.
 */

import { campaignControlRoute } from "../control-response";

export const POST = campaignControlRoute(
  "pause",
  "Pause signal sent. Campaign will stop after current batch completes.",
);
