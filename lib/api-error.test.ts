// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";

import { internalErrorResponse } from "@/lib/api-error";

describe("internalErrorResponse", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("logs the full error and returns a static 500 JSON payload without internal details", async () => {
    const consoleErrorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const internalError = new Error(
      "Invalid `prisma.campaign.findMany()` invocation: connect ECONNREFUSED 127.0.0.1:5432 DATABASE_URL",
    );

    const response = internalErrorResponse(
      "[TEST] Error doing work:",
      "Failed to complete request",
      internalError,
    );

    expect(response.status).toBe(500);
    const body = await response.json();
    expect(body).toEqual({
      success: false,
      error: "Failed to complete request",
    });
    expect(JSON.stringify(body)).not.toMatch(
      /(prisma|ECONNREFUSED|DATABASE_URL|127\.0\.0\.1|Invalid `|invocation)/i,
    );
    expect(consoleErrorSpy).toHaveBeenCalledWith("[TEST] Error doing work:", internalError);
  });
});
