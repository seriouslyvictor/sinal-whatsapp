import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({
  usePathname: () => "/campaigns",
  useSearchParams: () => new URLSearchParams(),
}));

import { ContextPanel } from "@/components/app-shell/context-panel";
import { LiveStateContext, type ShellLiveState } from "@/components/app-shell/live-state";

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

describe("ContextPanel polling behavior", () => {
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

  it("sends zero /api/campaigns requests when collapsed or hidden below lg (visible=false)", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async () =>
      Response.json({
        success: true,
        data: [],
        pagination: { page: 1, limit: 30, total: 0, totalPages: 0 },
      }),
    );

    const live = makeLiveContext();
    await act(async () => {
      root.render(
        createElement(
          LiveStateContext.Provider,
          { value: live },
          createElement(ContextPanel, { section: "envios", visible: false, onCollapse: () => {} }),
        ),
      );
    });

    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000);
    });
    expect(fetchSpy).not.toHaveBeenCalled();

    // Expanding the panel fetches once and does not run an independent 5s poll loop.
    await act(async () => {
      root.render(
        createElement(
          LiveStateContext.Provider,
          { value: live },
          createElement(ContextPanel, { section: "envios", visible: true, onCollapse: () => {} }),
        ),
      );
    });
    expect(fetchSpy).toHaveBeenCalledTimes(1);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(30_000);
    });
    expect(fetchSpy).toHaveBeenCalledTimes(1);

    // A mutation (campaignVersion bump) triggers a coordinated refresh.
    await act(async () => {
      root.render(
        createElement(
          LiveStateContext.Provider,
          { value: makeLiveContext({ campaignVersion: 1 }) },
          createElement(ContextPanel, { section: "envios", visible: true, onCollapse: () => {} }),
        ),
      );
    });
    expect(fetchSpy).toHaveBeenCalledTimes(2);
  });
});
