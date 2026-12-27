import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import PainelPage from "@/app/painel/page";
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

function runningCampaign(): Campaign {
  return {
    id: "c1",
    name: "Aviso",
    status: "RUNNING",
    totalContacts: 10,
    sentCount: 3,
    deliveredCount: 2,
    readCount: 0,
    failedCount: 0,
    skippedCount: 0,
    createdAt: "2026-10-01T12:00:00.000Z",
    _count: { messages: 10 },
  };
}

describe("PainelPage visibility-aware polling", () => {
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

  it("pauses /api/dashboard/stats and /api/campaigns polling while hidden and refreshes once on focus", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes("/api/dashboard/stats")) {
        return Response.json({
          success: true,
          data: {
            sent: { label: "Enviadas", total: 3, rate: 100 },
            delivered: { label: "Entregues", total: 2, rate: 67 },
            read: { label: "Lidas", total: 1, rate: 33 },
            failed: { label: "Falharam", total: 0, rate: 0 },
            comparison: null,
          },
        });
      }
      return Response.json({
        success: true,
        data: [runningCampaign()],
        pagination: { page: 1, limit: 10, total: 1, totalPages: 1 },
      });
    });

    const statsCalls = () => fetchSpy.mock.calls.filter(([u]) => String(u).includes("/api/dashboard/stats")).length;

    await act(async () => {
      root.render(
        createElement(
          LiveStateContext.Provider,
          { value: makeLiveContext() },
          createElement(PainelPage),
        ),
      );
    });
    expect(statsCalls()).toBe(1);

    // Visible while sending -> polls after 10s.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_000);
    });
    expect(statsCalls()).toBe(2);

    // Hidden -> zero recurring stats or campaigns polls.
    setDocumentHidden(true);
    document.dispatchEvent(new Event("visibilitychange"));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000);
    });
    expect(statsCalls()).toBe(2);

    // Focus returns -> single refresh.
    setDocumentHidden(false);
    await act(async () => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    expect(statsCalls()).toBe(3);
  });
});
