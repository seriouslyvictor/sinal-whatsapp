/**
 * The demo's clock. No message leaves the browser: each request first moves the
 * state to the present, sending one simulated message per gap, then its
 * receipts. The real gap is 20 to 40 seconds; here it is short enough to watch.
 */
import type { DemoEnvio, DemoMessage, DemoState } from "@/lib/demo/state";

export const DEMO_GAP_MS = 2_500;
const DELIVERED_AFTER_MS = 2_000;
const READ_AFTER_MS = 6_000;
/** The simulated phone answers a pairing after this long. */
export const DEMO_PAIRING_MS = 6_000;

const isQueued = (message: DemoMessage) => message.status === "PENDING" || message.status === "QUEUED";

function sendDue(envio: DemoEnvio, now: number): void {
  while (envio.status === "RUNNING" && envio.nextSendAt !== null && envio.nextSendAt <= now) {
    const at = envio.nextSendAt;
    const next = envio.messages.find(isQueued);
    envio.updatedAt = at;
    if (!next) {
      envio.status = "COMPLETED";
      envio.completedAt = at;
      envio.nextSendAt = null;
      return;
    }
    next.status = "SENT";
    next.sentAt = at;
    next.live = true;
    envio.nextSendAt = at + DEMO_GAP_MS;
  }
}

function receiveReceipts(envio: DemoEnvio, now: number): void {
  envio.messages.forEach((message, index) => {
    if (!message.live || message.sentAt === null) return;
    const age = now - message.sentAt;
    // One Recipient in seven has the phone off, one in three has read receipts off.
    if (index % 7 === 6 || age < DELIVERED_AFTER_MS) return;
    message.status = index % 3 !== 1 && age >= READ_AFTER_MS ? "READ" : "DELIVERED";
  });
}

export function startSending(envio: DemoEnvio, now: number): void {
  envio.status = "RUNNING";
  envio.startedAt ??= now;
  envio.completedAt = null;
  envio.updatedAt = now;
  envio.nextSendAt = now + DEMO_GAP_MS;
  // As in the real executor, a retry skips the numbers that can't receive at all.
  for (const message of envio.messages) {
    if (message.status === "FAILED" && !message.recipientUnreachable) {
      message.status = "PENDING";
      message.errorMessage = null;
    }
  }
}

/** Brings the state to `now`. */
export function advance(state: DemoState, now: number): void {
  for (const envio of state.envios) sendDue(envio, now);
  // An Envio in the queue starts once nothing else is sending.
  if (!state.envios.some((envio) => envio.status === "RUNNING")) {
    const queued = state.envios.find((envio) => envio.status === "PENDING");
    if (queued) startSending(queued, now);
  }
  for (const envio of state.envios) receiveReceipts(envio, now);

  const { sender } = state;
  if (sender.connectsAt !== null && sender.connectsAt <= now) {
    sender.connectsAt = null;
    sender.challenge = null;
  }
}

export function messageStats(envio: DemoEnvio): Partial<Record<DemoMessage["status"], number>> {
  const stats: Partial<Record<DemoMessage["status"], number>> = {};
  for (const { status } of envio.messages) stats[status] = (stats[status] ?? 0) + 1;
  return stats;
}

export function unsentCount(envio: DemoEnvio): number {
  return envio.messages.filter(isQueued).length;
}
