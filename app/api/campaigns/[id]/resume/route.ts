/**
 * POST /api/campaigns/[id]/resume - Resume a paused Campaign
 *
 * Resume behaves exactly like start: same legal transitions, same Sending Cap,
 * and a fresh run that picks up the Messages not yet sent.
 */

import { campaignControlRoute } from "../control-response";

export const POST = campaignControlRoute("resume", "Campaign resumed successfully");
