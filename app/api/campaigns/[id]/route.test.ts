// @vitest-environment node
import { NextRequest } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";

const { getPrismaMock } = vi.hoisted(() => ({
  getPrismaMock: vi.fn(),
}));

vi.mock("@/lib/prisma", () => ({
  getPrisma: getPrismaMock,
}));

import { DELETE, GET, PATCH } from "@/app/api/campaigns/[id]/route";

const INTERNAL_ERROR_PATTERN =
  /(prisma|ECONNREFUSED|DATABASE_URL|127\.0\.0\.1|Invalid `|invocation)/i;

describe("/api/campaigns/[id] 500 error handling", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    getPrismaMock.mockReset();
  });

  it("returns a static 500 message on GET without leaking internal error details", async () => {
    const consoleErrorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const internalError = new Error(
      "Invalid `prisma.campaign.findUnique()` invocation: connect ECONNREFUSED 127.0.0.1:5432 DATABASE_URL",
    );
    getPrismaMock.mockImplementation(() => {
      throw internalError;
    });

    const response = await GET(new NextRequest("http://localhost/api/campaigns/inert-id"), {
      params: Promise.resolve({ id: "inert-id" }),
    });

    expect(response.status).toBe(500);
    const body = await response.json();
    expect(body).toEqual({
      success: false,
      error: "Failed to fetch campaign",
    });
    expect(JSON.stringify(body)).not.toMatch(INTERNAL_ERROR_PATTERN);
    expect(consoleErrorSpy).toHaveBeenCalledWith(
      "[CAMPAIGN] Error fetching campaign:",
      internalError,
    );
  });

  it("returns a static 500 message on DELETE without leaking internal error details", async () => {
    const consoleErrorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const internalError = new Error(
      "Invalid `prisma.campaign.deleteMany()` invocation: connect ECONNREFUSED 127.0.0.1:5432 DATABASE_URL",
    );
    getPrismaMock.mockImplementation(() => {
      throw internalError;
    });

    const response = await DELETE(
      new NextRequest("http://localhost/api/campaigns/inert-id", { method: "DELETE" }),
      { params: Promise.resolve({ id: "inert-id" }) },
    );

    expect(response.status).toBe(500);
    const body = await response.json();
    expect(body).toEqual({
      success: false,
      error: "Failed to delete campaign",
    });
    expect(JSON.stringify(body)).not.toMatch(INTERNAL_ERROR_PATTERN);
    expect(consoleErrorSpy).toHaveBeenCalledWith(
      "[CAMPAIGN] Error deleting campaign:",
      internalError,
    );
  });

  it("returns a static 500 message on PATCH without leaking internal error details", async () => {
    const consoleErrorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const internalError = new Error(
      "Invalid `prisma.campaign.update()` invocation: connect ECONNREFUSED 127.0.0.1:5432 DATABASE_URL",
    );
    getPrismaMock.mockImplementation(() => {
      throw internalError;
    });

    const response = await PATCH(
      new NextRequest("http://localhost/api/campaigns/inert-id", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: "inert" }),
      }),
      { params: Promise.resolve({ id: "inert-id" }) },
    );

    expect(response.status).toBe(500);
    const body = await response.json();
    expect(body).toEqual({
      success: false,
      error: "Failed to update campaign",
    });
    expect(JSON.stringify(body)).not.toMatch(INTERNAL_ERROR_PATTERN);
    expect(consoleErrorSpy).toHaveBeenCalledWith(
      "[CAMPAIGN] Error updating campaign:",
      internalError,
    );
  });
});
