/**
 * Which Campaign control actions are legal from which status. The Campaign
 * control module (lib/campaign-control.ts) is the only public way to take
 * these actions; this table lives apart from it only so the executor can
 * re-check "start" under its advisory lock without importing the control
 * module that sits above it.
 */

import type { CampaignStatus } from "@prisma/client";

export type CampaignAction = "start" | "resume" | "pause" | "cancel";

// Resume is start: both hand the Campaign to the runner, whose initialize
// step picks it up from wherever it left off.
const ENTER_SENDING: { readonly from: readonly CampaignStatus[]; readonly to: CampaignStatus } = {
  from: ["DRAFT", "PAUSED", "FAILED"],
  to: "RUNNING",
};

export const CAMPAIGN_TRANSITIONS: Record<
  CampaignAction,
  { readonly from: readonly CampaignStatus[]; readonly to: CampaignStatus }
> = {
  start: ENTER_SENDING,
  resume: ENTER_SENDING,
  pause: {
    from: ["RUNNING", "PENDING"],
    to: "PAUSED",
  },
  cancel: {
    // While running too: a tick already in flight is stopped by the status
    // re-check in the executor's claim and send steps.
    from: ["PAUSED", "RUNNING", "PENDING"],
    to: "CANCELLED",
  },
};

export function isLegalCampaignTransition(
  action: CampaignAction,
  status: CampaignStatus,
): boolean {
  return CAMPAIGN_TRANSITIONS[action].from.includes(status);
}

export function illegalCampaignTransitionMessage(
  action: CampaignAction,
  status: CampaignStatus,
): string {
  return `Campaign cannot ${action} from ${status}`;
}
