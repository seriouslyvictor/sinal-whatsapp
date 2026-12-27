/**
 * Shared by the start, resume, pause and cancel routes: each one calls the
 * Campaign control module and maps its result to HTTP here, so the same
 * refusal always gets the same response.
 */

import { NextRequest, NextResponse } from "next/server";

import { internalErrorResponse } from "@/lib/api-error";
import {
  createDefaultCampaignControl,
  type CampaignControl,
  type CampaignControlRefusalCode,
  type CampaignControlResult,
} from "@/lib/campaign-control";

const REFUSAL_STATUS: Record<CampaignControlRefusalCode, number> = {
  campaign_not_found: 404,
  invalid_campaign_state: 409,
  sending_cap_exceeded: 403,
  number_not_ready: 409,
  no_pending_messages: 409,
};

export function campaignControlResponse(
  result: CampaignControlResult,
  successMessage: string,
) {
  if (!result.ok) {
    return NextResponse.json(
      { success: false, error: result.message, code: result.code },
      { status: REFUSAL_STATUS[result.code] },
    );
  }

  return NextResponse.json({
    success: true,
    data: result.campaign,
    message: successMessage,
  });
}

export function campaignControlRoute(
  action: keyof CampaignControl,
  successMessage: string,
) {
  return async function POST(
    _request: NextRequest,
    { params }: { params: Promise<{ id: string }> },
  ) {
    try {
      const { id } = await params;
      const result = await createDefaultCampaignControl()[action](id);
      return campaignControlResponse(result, successMessage);
    } catch (error) {
      return internalErrorResponse(
        `[CAMPAIGN] Error on ${action}:`,
        `Failed to ${action} campaign`,
        error,
      );
    }
  };
}
