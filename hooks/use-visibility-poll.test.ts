import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useVisibilityPoll, type VisibilityPollOptions } from "@/hooks/use-visibility-poll";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function setDocumentHidden(hidden: boolean) {
  Object.defineProperty(document, "hidden", {
    configurable: true,
    value: hidden,
  });
}

describe("useVisibilityPoll", () => {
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

  function Harness({
    onPoll,
    intervalMs,
    options,
  }: {
    onPoll: () => unknown;
    intervalMs: number;
    options?: VisibilityPollOptions;
  }) {
    useVisibilityPoll(onPoll, intervalMs, options);
    return null;
  }

  it("runs one initial tick even when hidden, then skips scheduled ticks until visible", async () => {
    setDocumentHidden(true);
    const onPoll = vi.fn(async () => {});

    await act(async () => {
      root.render(createElement(Harness, { onPoll, intervalMs: 3_000 }));
    });

    expect(onPoll).toHaveBeenCalledTimes(1);

    // Subsequent ticks while still hidden do not invoke onPoll.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(9_000);
    });
    expect(onPoll).toHaveBeenCalledTimes(1);

    // Becoming visible triggers resume (defaults to onPoll) and resumes scheduled ticks.
    setDocumentHidden(false);
    await act(async () => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    expect(onPoll).toHaveBeenCalledTimes(2);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(3_000);
    });
    expect(onPoll).toHaveBeenCalledTimes(3);
  });

  it("invokes custom onResume on visibilitychange and online when resumeOnOnline is enabled", async () => {
    const onPoll = vi.fn(async () => {});
    const onResume = vi.fn(async () => {});

    await act(async () => {
      root.render(
        createElement(Harness, {
          onPoll,
          intervalMs: 3_000,
          options: { onResume, resumeOnOnline: true },
        }),
      );
    });

    expect(onPoll).toHaveBeenCalledTimes(1);
    expect(onResume).toHaveBeenCalledTimes(0);

    // visibilitychange while hidden does not call onResume.
    setDocumentHidden(true);
    await act(async () => {
      document.dispatchEvent(new Event("visibilitychange"));
      window.dispatchEvent(new Event("online"));
    });
    expect(onResume).toHaveBeenCalledTimes(0);

    // visibilitychange and online while visible call onResume (not onPoll).
    setDocumentHidden(false);
    await act(async () => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    expect(onResume).toHaveBeenCalledTimes(1);
    expect(onPoll).toHaveBeenCalledTimes(1);

    await act(async () => {
      window.dispatchEvent(new Event("online"));
    });
    expect(onResume).toHaveBeenCalledTimes(2);
    expect(onPoll).toHaveBeenCalledTimes(1);
  });

  it("does not listen to online events when resumeOnOnline is false", async () => {
    const onPoll = vi.fn(async () => {});

    await act(async () => {
      root.render(createElement(Harness, { onPoll, intervalMs: 4_000 }));
    });
    expect(onPoll).toHaveBeenCalledTimes(1);

    await act(async () => {
      window.dispatchEvent(new Event("online"));
    });
    expect(onPoll).toHaveBeenCalledTimes(1);
  });

  it("respects enabled toggle and runs onCleanup when disabled or unmounted", async () => {
    const onPoll = vi.fn(async () => {});
    const onCleanup = vi.fn();

    // Start disabled: no polling, no listeners, no cleanup.
    await act(async () => {
      root.render(
        createElement(Harness, {
          onPoll,
          intervalMs: 3_000,
          options: { enabled: false, resumeOnOnline: true, onCleanup },
        }),
      );
    });
    expect(onPoll).toHaveBeenCalledTimes(0);
    expect(onCleanup).toHaveBeenCalledTimes(0);

    await act(async () => {
      document.dispatchEvent(new Event("visibilitychange"));
      window.dispatchEvent(new Event("online"));
      await vi.advanceTimersByTimeAsync(6_000);
    });
    expect(onPoll).toHaveBeenCalledTimes(0);

    // Enable: starts initial tick and polling.
    await act(async () => {
      root.render(
        createElement(Harness, {
          onPoll,
          intervalMs: 3_000,
          options: { enabled: true, resumeOnOnline: true, onCleanup },
        }),
      );
    });
    expect(onPoll).toHaveBeenCalledTimes(1);

    // Disable: runs cleanup, cancels timer, removes listeners.
    await act(async () => {
      root.render(
        createElement(Harness, {
          onPoll,
          intervalMs: 3_000,
          options: { enabled: false, resumeOnOnline: true, onCleanup },
        }),
      );
    });
    expect(onCleanup).toHaveBeenCalledTimes(1);

    await act(async () => {
      document.dispatchEvent(new Event("visibilitychange"));
      window.dispatchEvent(new Event("online"));
      await vi.advanceTimersByTimeAsync(6_000);
    });
    expect(onPoll).toHaveBeenCalledTimes(1);
  });

  it("stops scheduling further ticks if unmounted while an async poll is in flight", async () => {
    let resolveFirst!: () => void;
    const onPoll = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          resolveFirst = resolve;
        }),
    );
    const onCleanup = vi.fn();

    await act(async () => {
      root.render(
        createElement(Harness, {
          onPoll,
          intervalMs: 2_000,
          options: { onCleanup },
        }),
      );
    });
    expect(onPoll).toHaveBeenCalledTimes(1);

    // Unmount before the first poll resolves.
    act(() => {
      root.unmount();
    });
    expect(onCleanup).toHaveBeenCalledTimes(1);

    // Resolving the in-flight poll must not schedule another tick.
    await act(async () => {
      resolveFirst();
      await Promise.resolve();
      await vi.advanceTimersByTimeAsync(10_000);
    });
    expect(onPoll).toHaveBeenCalledTimes(1);
  });

  it("does not restart polling when inline callbacks change across re-renders", async () => {
    const firstPoll = vi.fn(async () => {});
    const secondPoll = vi.fn(async () => {});
    const onCleanup = vi.fn();

    await act(async () => {
      root.render(
        createElement(Harness, {
          onPoll: firstPoll,
          intervalMs: 3_000,
          options: { onCleanup },
        }),
      );
    });
    expect(firstPoll).toHaveBeenCalledTimes(1);
    expect(onCleanup).toHaveBeenCalledTimes(0);

    // Re-render with a fresh callback reference.
    await act(async () => {
      root.render(
        createElement(Harness, {
          onPoll: secondPoll,
          intervalMs: 3_000,
          options: { onCleanup },
        }),
      );
    });
    expect(onCleanup).toHaveBeenCalledTimes(0);
    expect(secondPoll).toHaveBeenCalledTimes(0);

    // Next scheduled tick invokes the latest callback without tearing down the loop.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3_000);
    });
    expect(firstPoll).toHaveBeenCalledTimes(1);
    expect(secondPoll).toHaveBeenCalledTimes(1);
  });

  it("reschedules without tearing down or double-fetching when intervalMs changes", async () => {
    const onPoll = vi.fn(async () => {});
    const onCleanup = vi.fn();

    await act(async () => {
      root.render(createElement(Harness, { onPoll, intervalMs: 3_000, options: { onCleanup } }));
    });
    expect(onPoll).toHaveBeenCalledTimes(1);

    // Back off from 3s to 60s: no cleanup, no immediate duplicate poll.
    await act(async () => {
      root.render(createElement(Harness, { onPoll, intervalMs: 60_000, options: { onCleanup } }));
    });
    expect(onCleanup).toHaveBeenCalledTimes(0);
    expect(onPoll).toHaveBeenCalledTimes(1);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(30_000);
    });
    expect(onPoll).toHaveBeenCalledTimes(1);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(30_000);
    });
    expect(onPoll).toHaveBeenCalledTimes(2);

    // Speed back up to 3s: reschedules pending 60s timer to 3s without waiting 60s.
    await act(async () => {
      root.render(createElement(Harness, { onPoll, intervalMs: 3_000, options: { onCleanup } }));
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3_000);
    });
    expect(onPoll).toHaveBeenCalledTimes(3);
  });

  it("supports null intervalMs with skipInitial for focus-only refresh", async () => {
    const onPoll = vi.fn(async () => {});

    await act(async () => {
      root.render(
        createElement(Harness, {
          onPoll,
          intervalMs: null as unknown as number,
          options: { skipInitial: true },
        }),
      );
    });
    expect(onPoll).toHaveBeenCalledTimes(0);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(120_000);
    });
    expect(onPoll).toHaveBeenCalledTimes(0);

    // Returning to the tab triggers a single refresh.
    setDocumentHidden(true);
    document.dispatchEvent(new Event("visibilitychange"));
    setDocumentHidden(false);
    await act(async () => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    expect(onPoll).toHaveBeenCalledTimes(1);
  });
});
