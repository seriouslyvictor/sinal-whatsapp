/**
 * POST /api/campaigns/[id]/cancel - Cancel a paused or running Campaign
 */

import { campaignControlRoute } from "../control-response";

export const POST = campaignControlRoute("cancel", "Campaign cancelled successfully");
