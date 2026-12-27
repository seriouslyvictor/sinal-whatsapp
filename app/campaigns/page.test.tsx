import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import CampaignsListPage from "@/app/campaigns/page";
import { LiveStateContext, type ShellLiveState } from "@/components/app-shell/live-state";
import type { Campaign } from "@/types/campaign";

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

function makeCampaign(status: Campaign["status"]): Campaign {
  return {
    id: "c1",
    name: "Aviso",
    status,
    totalContacts: 10,
    sentCount: 10,
    deliveredCount: 10,
    readCount: 5,
    failedCount: 0,
    skippedCount: 0,
    createdAt: "2026-10-01T12:00:00.000Z",
    _count: { messages: 10 },
  };
}

describe("CampaignsListPage polling", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    vi.useFakeTimers();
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

  it("does not run recurring polls when idle, and refreshes once when returning to the tab", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async () =>
      Response.json({
        success: true,
        data: [makeCampaign("COMPLETED")],
        pagination: { page: 1, limit: 20, total: 1, totalPages: 1 },
      }),
    );

    await act(async () => {
      root.render(
        createElement(
          LiveStateContext.Provider,
          { value: makeLiveContext() },
          createElement(CampaignsListPage),
        ),
      );
    });
    expect(fetchSpy).toHaveBeenCalledTimes(1);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000);
    });
    expect(fetchSpy).toHaveBeenCalledTimes(1);

    setDocumentHidden(true);
    document.dispatchEvent(new Event("visibilitychange"));
    setDocumentHidden(false);
    await act(async () => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    expect(fetchSpy).toHaveBeenCalledTimes(2);
  });

  it("pauses active polling when document.hidden is true", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async () =>
      Response.json({
        success: true,
        data: [makeCampaign("RUNNING")],
        pagination: { page: 1, limit: 20, total: 1, totalPages: 1 },
      }),
    );

    await act(async () => {
      root.render(
        createElement(
          LiveStateContext.Provider,
          { value: makeLiveContext() },
          createElement(CampaignsListPage),
        ),
      );
    });
    expect(fetchSpy).toHaveBeenCalledTimes(1);

    // Active visible tab polls at 10s cadence.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_000);
    });
    expect(fetchSpy).toHaveBeenCalledTimes(2);

    // Hidden tab sends zero recurring requests.
    setDocumentHidden(true);
    document.dispatchEvent(new Event("visibilitychange"));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000);
    });
    expect(fetchSpy).toHaveBeenCalledTimes(2);
  });
});
