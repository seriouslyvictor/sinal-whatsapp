import { act, createElement, useEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  LIVE_ACTIVE_POLL_MS,
  LIVE_IDLE_POLL_MS,
  LiveStateContext,
  mergeLiveEnvios,
  useLiveState,
  type LiveState,
} from "@/components/app-shell/live-state";
import { SenderNumberPanel } from "@/components/sender-number-panel";
import type { Campaign } from "@/types/campaign";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function setDocumentHidden(hidden: boolean) {
  Object.defineProperty(document, "hidden", { configurable: true, value: hidden });
}

function makeCampaign(overrides: Partial<Campaign> = {}): Campaign {
  return {
    id: "c1",
    name: "Aviso",
    status: "RUNNING",
    totalContacts: 10,
    sentCount: 2,
    deliveredCount: 1,
    readCount: 0,
    failedCount: 0,
    skippedCount: 0,
    createdAt: "2026-10-01T12:00:00.000Z",
    _count: { messages: 10 },
    ...overrides,
  };
}

describe("mergeLiveEnvios", () => {
  it("overlays updated live counts and status while keeping unchanged rows referentially equal", () => {
    const first = makeCampaign({ id: "c1", sentCount: 2, deliveredCount: 1 });
    const second = makeCampaign({ id: "c2", status: "COMPLETED", sentCount: 5, deliveredCount: 5 });
    const merged = mergeLiveEnvios([first, second], [
      {
        id: "c1",
        name: "Aviso",
        status: "RUNNING",
        totalContacts: 10,
        sentCount: 6,
        deliveredCount: 4,
        failedCount: 1,
        skippedCount: 0,
      },
    ]);

    expect(merged[0]).toMatchObject({ id: "c1", sentCount: 6, deliveredCount: 4, failedCount: 1 });
    expect(merged[1]).toBe(second);
  });
});

describe("useLiveState and shared sender hook", () => {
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

  it("backs off /api/live-status to 60s when idle and resumes 4s polling when a campaign becomes active", async () => {
    let livePayload: LiveState = { envios: [], remainingToday: 100, perDay: 100, sentToday: 0 };
    let notifyFn!: () => Promise<void>;

    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.startsWith("/api/live-status")) return Response.json(livePayload);
      return Response.json({
        id: "institution",
        state: "connected",
        ready: true,
        phone: "5511987654300",
        checkedAt: "2026-10-01T12:00:00.000Z",
        methods: ["qr", "phone_code"],
        generation: 1,
        challenge: null,
        retryAt: null,
        failure: null,
      });
    });

    function Harness({ onReady }: { onReady: (fn: () => Promise<void>) => void }) {
      const live = useLiveState();
      useEffect(() => {
        onReady(live.notifyCampaignChange);
      }, [live.notifyCampaignChange, onReady]);
      return null;
    }

    const liveCalls = () => fetchSpy.mock.calls.filter(([u]) => String(u).startsWith("/api/live-status")).length;

    await act(async () => {
      root.render(
        createElement(Harness, {
          onReady: (fn) => {
            notifyFn = fn;
          },
        }),
      );
    });
    expect(liveCalls()).toBe(1);

    // Idle: no poll after 30s.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(30_000);
    });
    expect(liveCalls()).toBe(1);

    // At 60s, one idle poll runs.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(LIVE_IDLE_POLL_MS - 30_000);
    });
    expect(liveCalls()).toBe(2);

    // Campaign starts -> notifyCampaignChange refreshes and resumes 4s polling.
    livePayload = {
      envios: [{ id: "c1", name: "Aviso", status: "RUNNING", totalContacts: 10, sentCount: 1, deliveredCount: 0, failedCount: 0, skippedCount: 0 }],
      remainingToday: 99,
      perDay: 100,
      sentToday: 1,
    };
    await act(async () => {
      await notifyFn();
    });
    expect(liveCalls()).toBe(3);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(LIVE_ACTIVE_POLL_MS);
    });
    expect(liveCalls()).toBe(4);

    // Hidden tab pauses all live-status polling.
    setDocumentHidden(true);
    document.dispatchEvent(new Event("visibilitychange"));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(LIVE_ACTIVE_POLL_MS * 5);
    });
    expect(liveCalls()).toBe(4);
  });

  it("shares a single useSenderNumber polling loop with SenderNumberPanel inside LiveStateContext", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.startsWith("/api/live-status")) {
        return Response.json({ envios: [], remainingToday: 100, perDay: 100, sentToday: 0 });
      }
      return Response.json({
        id: "institution",
        state: "connected",
        ready: true,
        phone: "5511987654300",
        checkedAt: "2026-10-01T12:00:00.000Z",
        methods: ["qr", "phone_code"],
        generation: 1,
        challenge: null,
        retryAt: null,
        failure: null,
      });
    });

    function ShellWithPanel() {
      const live = useLiveState();
      const shared = { ...live, openNewEnvio: () => {}, openNewEnvioFrom: () => {} };
      return createElement(LiveStateContext.Provider, { value: shared }, createElement(SenderNumberPanel));
    }

    const senderCalls = () => fetchSpy.mock.calls.filter(([u]) => String(u).startsWith("/api/sender-number")).length;

    await act(async () => {
      root.render(createElement(ShellWithPanel));
    });
    // Only ONE initial /api/sender-number request, not two!
    expect(senderCalls()).toBe(1);

    // Connected steady state: at most 1 request per minute.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000);
    });
    expect(senderCalls()).toBe(2);
  });
});
