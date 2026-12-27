import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  SENDER_FAST_POLL_MS,
  SENDER_STEADY_POLL_MS,
  useSenderNumber,
} from "@/hooks/use-sender-number";
import type { SenderNumberView } from "@/types/sender-number";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function setDocumentHidden(hidden: boolean) {
  Object.defineProperty(document, "hidden", { configurable: true, value: hidden });
}

function senderView(overrides: Partial<SenderNumberView> = {}): SenderNumberView {
  return {
    id: "institution",
    state: "disconnected",
    ready: false,
    phone: null,
    checkedAt: "2026-10-01T12:00:00.000Z",
    methods: ["qr", "phone_code"],
    generation: 1,
    challenge: null,
    retryAt: null,
    failure: null,
    ...overrides,
  };
}

describe("useSenderNumber polling cadence", () => {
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

  function Harness({ enabled = true }: { enabled?: boolean }) {
    useSenderNumber(enabled);
    return null;
  }

  it("keeps 3-second polling while disconnected and backs off to 60 seconds once ready", async () => {
    let connected = false;
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async () =>
      Response.json(
        connected
          ? senderView({ state: "connected", ready: true, phone: "5511987654300" })
          : senderView({ state: "disconnected", ready: false }),
      ),
    );

    await act(async () => {
      root.render(createElement(Harness));
    });
    expect(fetchSpy).toHaveBeenCalledTimes(1);

    // Still disconnected -> polls again after 3s.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(SENDER_FAST_POLL_MS);
    });
    expect(fetchSpy).toHaveBeenCalledTimes(2);

    // Next poll sees connected=true -> backs off to 60s.
    connected = true;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(SENDER_FAST_POLL_MS);
    });
    expect(fetchSpy).toHaveBeenCalledTimes(3);

    // No requests during the next 59s while steady-state connected.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(SENDER_STEADY_POLL_MS - 1_000);
    });
    expect(fetchSpy).toHaveBeenCalledTimes(3);

    // At 60s, one steady-state check runs.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1_000);
    });
    expect(fetchSpy).toHaveBeenCalledTimes(4);
  });

  it("sends zero recurring requests while the tab is hidden", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async () =>
      Response.json(senderView({ state: "connected", ready: true, phone: "5511987654300" })),
    );

    await act(async () => {
      root.render(createElement(Harness));
    });
    expect(fetchSpy).toHaveBeenCalledTimes(1);

    setDocumentHidden(true);
    document.dispatchEvent(new Event("visibilitychange"));

    await act(async () => {
      await vi.advanceTimersByTimeAsync(5 * SENDER_STEADY_POLL_MS);
    });
    expect(fetchSpy).toHaveBeenCalledTimes(1);

    setDocumentHidden(false);
    await act(async () => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    expect(fetchSpy).toHaveBeenCalledTimes(2);
  });
});
