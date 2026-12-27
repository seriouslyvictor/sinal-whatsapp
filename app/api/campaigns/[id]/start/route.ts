/**
 * POST /api/campaigns/[id]/start - Start a Campaign
 *
 * Campaign control checks the transition and the Sending Cap, then hands the
 * Campaign to the in-app runner, which the worker (lib/campaign-worker.ts)
 * drives tick by tick.
 */

import { campaignControlRoute } from "../control-response";

export const POST = campaignControlRoute("start", "Campaign started successfully");
