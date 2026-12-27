import type { NumberState } from "@/components/app-shell/live-state";

/**
 * True only when the Número de envio went from disconnected to connected while the app was open.
 * The first check (checking -> connected) and flaky "unknown" reads are not announced.
 */
export function justConnected(previous: NumberState | null, next: NumberState): boolean {
  return previous === "disconnected" && next === "connected";
}
