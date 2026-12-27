import { NextRequest } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";

const { createDefaultCampaignControlMock } = vi.hoisted(() => ({
  createDefaultCampaignControlMock: vi.fn(),
}));

vi.mock("@/lib/campaign-control", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/campaign-control")>();
  return {
    ...actual,
    createDefaultCampaignControl: createDefaultCampaignControlMock,
  };
});

import type { CampaignControl, CampaignControlRefusalCode } from "@/lib/campaign-control";

import { campaignControlResponse, campaignControlRoute } from "./control-response";

describe("campaignControlResponse", () => {
  it("returns the Campaign and the action's message on success", async () => {
    const startedAt = new Date("2026-09-29T12:00:00.000Z");

    const response = campaignControlResponse(
      {
        ok: true,
        campaign: {
          id: "campaign-1",
          name: "Rematrícula",
          status: "RUNNING",
          runId: "run-1",
          startedAt,
        },
      },
      "Campaign started successfully",
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      success: true,
      data: {
        id: "campaign-1",
        name: "Rematrícula",
        status: "RUNNING",
        runId: "run-1",
        startedAt: startedAt.toISOString(),
      },
      message: "Campaign started successfully",
    });
  });

  it.each<[CampaignControlRefusalCode, number]>([
    ["campaign_not_found", 404],
    ["invalid_campaign_state", 409],
    ["sending_cap_exceeded", 403],
    ["no_pending_messages", 409],
  ])("maps a %s refusal to %i with the refusal's message and code", async (code, status) => {
    const response = campaignControlResponse(
      { ok: false, code, message: "Refused for a reason" },
      "unused",
    );

    expect(response.status).toBe(status);
    expect(await response.json()).toEqual({
      success: false,
      error: "Refused for a reason",
      code,
    });
  });
});

describe("campaignControlRoute", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    createDefaultCampaignControlMock.mockReset();
  });

  it.each<keyof CampaignControl>(["start", "pause", "resume", "cancel"])(
    "returns a static 500 message on %s without leaking internal error text",
    async (action) => {
      const consoleErrorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
      const internalError = new Error(
        `Invalid \`prisma.campaign.findUnique()\` invocation during ${action}: connect ECONNREFUSED 127.0.0.1:5432 DATABASE_URL`,
      );
      createDefaultCampaignControlMock.mockReturnValue({
        [action]: vi.fn().mockRejectedValue(internalError),
      });

      const handler = campaignControlRoute(action, `Campaign ${action} succeeded`);
      const response = await handler(
        new NextRequest(`http://localhost/api/campaigns/inert-id/${action}`, { method: "POST" }),
        { params: Promise.resolve({ id: "inert-id" }) },
      );

      expect(response.status).toBe(500);
      const body = await response.json();
      expect(body).toEqual({
        success: false,
        error: `Failed to ${action} campaign`,
      });
      expect(JSON.stringify(body)).not.toMatch(
        /(prisma|ECONNREFUSED|DATABASE_URL|127\.0\.0\.1|Invalid `|invocation)/i,
      );
      expect(consoleErrorSpy).toHaveBeenCalledWith(`[CAMPAIGN] Error on ${action}:`, internalError);
    },
  );
});
