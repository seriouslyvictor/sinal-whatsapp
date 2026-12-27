import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn() }),
}));

import { LiveStateContext, type ShellLiveState } from "@/components/app-shell/live-state";
import {
  EnvioTracking,
  RECEIPT_GRACE_WINDOW_MS,
  TRACKING_POLL_MS,
  shouldContinueTrackingPoll,
} from "@/components/envio/tracking";
import type { CampaignStatusType } from "@/types/campaign";
import type { TrackingResponse } from "@/types/envio-tracking";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function setDocumentHidden(hidden: boolean) {
  Object.defineProperty(document, "hidden", { configurable: true, value: hidden });
}

function makeLiveContext(overrides: Partial<ShellLiveState> = {}): ShellLiveState {
  return {
    state: { envios: [], remainingToday: 100, perDay: 100, sentToday: 0 },
    number: "connected",
    sender: {} as ShellLiveState["sender"],
    control: vi.fn(async () => {}),
    refresh: vi.fn(async () => {}),
    campaignVersion: 0,
    notifyCampaignChange: vi.fn(async () => {}),
    openNewEnvio: vi.fn(),
    openNewEnvioFrom: vi.fn(),
    ...overrides,
  };
}

function makeSnapshot(status: CampaignStatusType, completedAt?: string): TrackingResponse {
  return {
    success: true,
    data: {
      id: "camp-1",
      name: "Aviso de matrícula",
      status,
      totalContacts: 2,
      sentCount: status === "DRAFT" ? 0 : 2,
      deliveredCount: status === "COMPLETED" ? 2 : 0,
      readCount: 0,
      failedCount: status === "FAILED" ? 2 : 0,
      skippedCount: 0,
      createdAt: "2026-10-01T12:00:00.000Z",
      completedAt,
      _count: { messages: 2 },
      template: null,
      sharedValues: null,
      preparedByAssistant: false,
      messages: [],
      messageStats: status === "DRAFT" ? { PENDING: 2 } : { DELIVERED: 2 },
      previews: [],
      optOut: null,
      failures: null,
      remainingToday: 100,
    },
    pagination: { page: 1, limit: 50, total: 2, totalPages: 1 },
  };
}

describe("shouldContinueTrackingPoll", () => {
  it("stops immediately for DRAFT, CANCELLED, and FAILED", () => {
    const now = Date.parse("2026-10-01T12:05:00.000Z");
    expect(shouldContinueTrackingPoll("DRAFT", undefined, now, null)).toBe(false);
    expect(shouldContinueTrackingPoll("CANCELLED", undefined, now, null)).toBe(false);
    expect(shouldContinueTrackingPoll("FAILED", undefined, now, null)).toBe(false);
  });

  it("continues for RUNNING, PENDING, and PAUSED", () => {
    const now = Date.parse("2026-10-01T12:05:00.000Z");
    expect(shouldContinueTrackingPoll("RUNNING", undefined, now, null)).toBe(true);
    expect(shouldContinueTrackingPoll("PENDING", undefined, now, null)).toBe(true);
    expect(shouldContinueTrackingPoll("PAUSED", undefined, now, null)).toBe(true);
  });

  it("allows COMPLETED only within RECEIPT_GRACE_WINDOW_MS", () => {
    const completedAt = "2026-10-01T12:00:00.000Z";
    const base = Date.parse(completedAt);
    expect(shouldContinueTrackingPoll("COMPLETED", completedAt, base + RECEIPT_GRACE_WINDOW_MS - 1, base)).toBe(true);
    expect(shouldContinueTrackingPoll("COMPLETED", completedAt, base + RECEIPT_GRACE_WINDOW_MS, base)).toBe(false);
  });
});

describe("EnvioTracking polling lifecycle", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-10-01T12:05:00.000Z"));
    setDocumentHidden(false);
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    container.remove();
    setDocumentHidden(false);
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it.each<CampaignStatusType>(["DRAFT", "CANCELLED", "FAILED"])(
    "stops recurring detail polls when status is %s",
    async (status) => {
      const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async () =>
        Response.json(makeSnapshot(status)),
      );

      await act(async () => {
        root.render(
          createElement(
            LiveStateContext.Provider,
            { value: makeLiveContext() },
            createElement(EnvioTracking, { campaignId: "camp-1" }),
          ),
        );
      });
      expect(fetchSpy).toHaveBeenCalledTimes(1);

      await act(async () => {
        await vi.advanceTimersByTimeAsync(TRACKING_POLL_MS * 10);
      });
      expect(fetchSpy).toHaveBeenCalledTimes(1);
    },
  );

  it("stops recurring detail polls for a COMPLETED campaign after the receipt grace window", async () => {
    // Completed 5 minutes ago -> past the 60s grace window immediately.
    const oldCompletedAt = "2026-10-01T12:00:00.000Z";
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async () =>
      Response.json(makeSnapshot("COMPLETED", oldCompletedAt)),
    );

    await act(async () => {
      root.render(
        createElement(
          LiveStateContext.Provider,
          { value: makeLiveContext() },
          createElement(EnvioTracking, { campaignId: "camp-1" }),
        ),
      );
    });
    expect(fetchSpy).toHaveBeenCalledTimes(1);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(TRACKING_POLL_MS * 10);
    });
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it("pauses polling while hidden and triggers an immediate refresh on control action", async () => {
    const notifyCampaignChange = vi.fn(async () => {});
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith("/pause")) return Response.json({ success: true });
      return Response.json(makeSnapshot("RUNNING"));
    });

    const detailCalls = () => fetchSpy.mock.calls.filter(([u]) => String(u).includes("includeMessages=true")).length;

    await act(async () => {
      root.render(
        createElement(
          LiveStateContext.Provider,
          { value: makeLiveContext({ notifyCampaignChange }) },
          createElement(EnvioTracking, { campaignId: "camp-1" }),
        ),
      );
    });
    expect(detailCalls()).toBe(1);

    // Hide tab -> zero recurring detail polls.
    setDocumentHidden(true);
    document.dispatchEvent(new Event("visibilitychange"));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(TRACKING_POLL_MS * 5);
    });
    expect(detailCalls()).toBe(1);

    // Return to tab -> immediate refresh.
    setDocumentHidden(false);
    await act(async () => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    expect(detailCalls()).toBe(2);

    // Clicking "Pausar" triggers control POST + immediate refresh + notifyCampaignChange.
    const pauseButton = Array.from(container.querySelectorAll("button")).find(
      (btn) => btn.textContent?.trim() === "Pausar",
    );
    expect(pauseButton).toBeDefined();
    await act(async () => {
      pauseButton!.click();
    });
    expect(notifyCampaignChange).toHaveBeenCalledTimes(1);
    expect(detailCalls()).toBe(3);
  });
});
