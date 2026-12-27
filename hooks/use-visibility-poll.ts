"use client";

import { useEffect, useRef } from "react";

export type VisibilityPollOptions = {
  enabled?: boolean;
  skipInitial?: boolean;
  onResume?: () => unknown;
  resumeOnOnline?: boolean;
  onCleanup?: () => void;
};

/**
 * Polls on a timeout loop while the tab is visible: runs one initial tick even
 * in a background tab (unless `skipInitial` is true), pauses scheduled ticks
 * while hidden, and triggers an immediate refresh when visibility (or
 * optionally network connectivity) returns. Passing `null` for `intervalMs`
 * disables recurring timers while keeping visibility-return refreshes active.
 */
export function useVisibilityPoll(
  onPoll: () => unknown,
  intervalMs: number | null,
  options: VisibilityPollOptions = {},
) {
  const { enabled = true, skipInitial = false, onResume, resumeOnOnline = false, onCleanup } = options;
  const callbacksRef = useRef({ onPoll, onResume, onCleanup });
  const intervalRef = useRef(intervalMs);
  const rescheduleRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    callbacksRef.current = { onPoll, onResume, onCleanup };
  });

  useEffect(() => {
    const previous = intervalRef.current;
    intervalRef.current = intervalMs;
    if (previous !== intervalMs) {
      rescheduleRef.current?.();
    }
  }, [intervalMs]);

  useEffect(() => {
    if (!enabled) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let disposed = false;
    let inFlight = false;

    const clearTimer = () => {
      if (timer !== undefined) {
        clearTimeout(timer);
        timer = undefined;
      }
    };

    const scheduleNext = () => {
      clearTimer();
      const delay = intervalRef.current;
      if (disposed || inFlight || document.hidden || delay === null) return;
      timer = setTimeout(() => {
        timer = undefined;
        void tick(false);
      }, delay);
    };

    // Run once even in a background tab (unless skipInitial), then poll only while visible.
    async function tick(first = false) {
      clearTimer();
      if (first || !document.hidden) {
        inFlight = true;
        try {
          await callbacksRef.current.onPoll();
        } finally {
          inFlight = false;
        }
      }
      scheduleNext();
    }

    const resume = () => {
      if (document.hidden) {
        clearTimer();
        return;
      }
      clearTimer();
      const handler = callbacksRef.current.onResume ?? callbacksRef.current.onPoll;
      inFlight = true;
      void Promise.resolve(handler()).finally(() => {
        inFlight = false;
        scheduleNext();
      });
    };

    rescheduleRef.current = () => {
      if (!disposed && !inFlight && !document.hidden) {
        scheduleNext();
      }
    };

    if (skipInitial) {
      scheduleNext();
    } else {
      void tick(true);
    }

    document.addEventListener("visibilitychange", resume);
    if (resumeOnOnline) {
      window.addEventListener("online", resume);
    }

    return () => {
      disposed = true;
      rescheduleRef.current = null;
      clearTimer();
      callbacksRef.current.onCleanup?.();
      document.removeEventListener("visibilitychange", resume);
      if (resumeOnOnline) {
        window.removeEventListener("online", resume);
      }
    };
  }, [enabled, skipInitial, resumeOnOnline]);
}
