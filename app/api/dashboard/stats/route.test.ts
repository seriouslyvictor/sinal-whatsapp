// @vitest-environment node
import { NextRequest } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";

const { getPrismaMock } = vi.hoisted(() => ({
  getPrismaMock: vi.fn(),
}));

vi.mock("@/lib/prisma", () => ({
  getPrisma: getPrismaMock,
}));

import { GET } from "@/app/api/dashboard/stats/route";

describe("GET /api/dashboard/stats", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    getPrismaMock.mockReset();
  });

  it("returns a static 500 message without leaking internal Prisma or DB error text", async () => {
    const consoleErrorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const internalError = new Error(
      "Invalid `prisma.message.groupBy()` invocation: connect ECONNREFUSED 127.0.0.1:5432 DATABASE_URL",
    );
    getPrismaMock.mockImplementation(() => {
      throw internalError;
    });

    const response = await GET(new NextRequest("http://localhost/api/dashboard/stats"));

    expect(response.status).toBe(500);
    const body = await response.json();
    expect(body).toEqual({
      success: false,
      error: "Failed to fetch stats",
    });
    expect(JSON.stringify(body)).not.toMatch(
      /(prisma|ECONNREFUSED|DATABASE_URL|127\.0\.0\.1|Invalid `|invocation)/i,
    );
    expect(consoleErrorSpy).toHaveBeenCalledWith(
      "[DASHBOARD_STATS] Error fetching stats:",
      internalError,
    );
  });
});
