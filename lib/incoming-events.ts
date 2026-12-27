/**
 * Provider-neutral incoming events (docs/architecture.md). Each Messaging Provider's
 * webhook normalizer produces these; one handler applies them, so nothing
 * past the normalizer knows which provider sent the webhook.
 */

import { CampaignStatus, MessageStatus, type Prisma, type PrismaClient } from "@prisma/client";

import type { MessageSender } from "@/lib/message-sender";
import { applyMessageStatus, type MessageStatusStore, type MessageStatusTransaction } from "@/lib/message-status";
import { OPT_OUT_CONFIRMATION, type OptOutSource } from "@/lib/opt-out";

export type IncomingMessageStatus = "SENT" | "DELIVERED" | "READ" | "FAILED";

export type ConnectionState = "connected" | "disconnected" | "logged-out" | "temporary-ban" | "connect-failure";

export type IncomingEvent =
  | {
      kind: "message-status";
      /** The provider account the webhook came from (SenderNumber.providerAccountId). */
      providerAccountId: string;
      messageIds: string[];
      status: IncomingMessageStatus;
      /** Why delivery failed, in the provider's words; only with FAILED. */
      reason?: string;
      timestamp?: string;
    }
  | {
      kind: "opt-out";
      providerAccountId: string;
      /** The Recipient's phone, normalized like Message.phone (5511987654321). */
      phone: string;
      source: OptOutSource;
      timestamp?: string;
    }
  | {
      kind: "connection";
      providerAccountId: string;
      state: ConnectionState;
      /** The provider's own code (WhatsApp's 401 logout, 101 ban reason, and so on). */
      code?: number;
      /** Why, in the provider's words. */
      reason?: string;
      /** How long a temporary ban lasts, from when it was reported. */
      banSeconds?: number;
    };

export type IncomingEventDependencies = {
  readonly database: Pick<PrismaClient, "$transaction" | "blocklist" | "campaign" | "message" | "pendingMessageStatus" | "senderConnectionEvent" | "senderNumber">;
  /** Sends the one opt-out confirmation. */
  readonly sender: MessageSender;
  readonly now?: () => Date;
};

function eventTime(timestamp: string | undefined, now: () => Date): Date {
  const parsed = timestamp ? new Date(timestamp) : new Date(Number.NaN);
  return Number.isNaN(parsed.getTime()) ? now() : parsed;
}

type StatusClient = Pick<Prisma.TransactionClient, "message" | "campaign">;

function statusOperations(transaction: StatusClient): MessageStatusTransaction {
  return {
    findMessageByProviderId: (messageId) =>
      transaction.message.findFirst({
        where: { messageId },
        select: { id: true, campaignId: true, status: true },
      }),
    compareAndSetMessage: async (id, expectedStatus, update) => {
      const updated = await transaction.message.updateMany({
        where: { id, status: expectedStatus },
        data: update,
      });
      return updated.count === 1;
    },
    incrementCampaign: async (campaignId, increments) => {
      await transaction.campaign.update({
        where: { id: campaignId },
        data: {
          sentCount: increments.sent !== 0 ? { increment: increments.sent } : undefined,
          deliveredCount: increments.delivered === 1 ? { increment: 1 } : undefined,
          readCount: increments.read === 1 ? { increment: 1 } : undefined,
          failedCount: increments.failed === 1 ? { increment: 1 } : undefined,
        },
      });
    },
  };
}

function statusStore(database: IncomingEventDependencies["database"]): MessageStatusStore {
  return {
    transaction: (work) => database.$transaction((transaction) => work(statusOperations(transaction))),
  };
}

/** A repeat of the same connection event within this window bumps the row it repeats. */
export const CONNECTION_REPEAT_WINDOW_MS = 60 * 60_000;

/** How long a status that matches no Message is held before the prune job drops it. */
export const HELD_STATUS_WINDOW_MS = 10 * 60_000;

const HELD_ORDER: Record<IncomingMessageStatus, number> = { SENT: 0, DELIVERED: 1, READ: 2, FAILED: 3 };

/**
 * Called by the executor, inside the transaction that stores a provider message
 * id: applies the statuses that beat the id, in rank order (a failure last), and
 * drops them. The state machine ignores what the Message already has, so a status
 * held twice never counts twice.
 */
export async function applyHeldStatuses(transaction: Prisma.TransactionClient, providerMessageId: string): Promise<void> {
  const held = await transaction.pendingMessageStatus.findMany({ where: { providerMessageId } });
  if (held.length === 0) return;

  const store: MessageStatusStore = { transaction: (work) => work(statusOperations(transaction)) };
  const ordered = held.sort(
    (a, b) => HELD_ORDER[a.status as IncomingMessageStatus] - HELD_ORDER[b.status as IncomingMessageStatus],
  );
  for (const status of ordered) {
    await applyMessageStatus(store, providerMessageId, status.status as IncomingMessageStatus, status.occurredAt, status.reason ?? undefined);
  }
  await transaction.pendingMessageStatus.deleteMany({ where: { id: { in: held.map((status) => status.id) } } });
}

/** Drops held statuses that no Message claimed within the window. Returns how many. */
export async function pruneHeldMessageStatuses(
  database: Pick<PrismaClient, "pendingMessageStatus">,
  now: Date = new Date(),
  windowMs: number = HELD_STATUS_WINDOW_MS,
): Promise<number> {
  const result = await database.pendingMessageStatus.deleteMany({
    where: { receivedAt: { lt: new Date(now.getTime() - windowMs) } },
  });
  return result.count;
}

/**
 * Applies incoming events from any Messaging Provider: status changes through
 * the out-of-order-tolerant state machine, opt-outs onto the Blocklist.
 */
export function createIncomingEventHandler({ database, sender, now = () => new Date() }: IncomingEventDependencies) {
  async function completeCampaignWhenFinished(campaignId: string): Promise<void> {
    const pendingCount = await database.message.count({
      where: { campaignId, status: { in: [MessageStatus.PENDING, MessageStatus.QUEUED] } },
    });
    if (pendingCount !== 0) return;

    await database.campaign.updateMany({
      where: { id: campaignId, status: CampaignStatus.RUNNING },
      data: { status: CampaignStatus.COMPLETED, completedAt: now() },
    });
  }

  async function applyStatus(event: Extract<IncomingEvent, { kind: "message-status" }>) {
    const occurredAt = eventTime(event.timestamp, now);
    const store = statusStore(database);
    const campaignIds = new Set<string>();
    for (const messageId of event.messageIds) {
      let campaignId = await applyMessageStatus(store, messageId, event.status, occurredAt, event.reason);
      if (!campaignId) {
        // Meta's id is stored only after the send returns, so this status may have beaten it:
        // hold it for the executor, then look again in case the id landed in between.
        // Holding also clears expired holds, so ids that never get stored (an Evolution
        // opt-out confirmation, say) don't pile up when events:prune isn't scheduled.
        await pruneHeldMessageStatuses(database, now());
        const held = await database.pendingMessageStatus.create({
          data: { providerMessageId: messageId, status: event.status, reason: event.reason, occurredAt },
          select: { id: true },
        });
        campaignId = await applyMessageStatus(store, messageId, event.status, occurredAt, event.reason);
        if (campaignId) await database.pendingMessageStatus.deleteMany({ where: { id: held.id } });
      }
      if (campaignId) campaignIds.add(campaignId);
    }
    for (const campaignId of campaignIds) await completeCampaignWhenFinished(campaignId);
  }

  /** Idempotent: only the request that adds the number sends the confirmation. */
  async function applyOptOut(event: Extract<IncomingEvent, { kind: "opt-out" }>) {
    const added = await database.blocklist.createMany({
      data: [{ phone: event.phone, source: event.source, reason: "Pediu para não receber avisos", addedAt: eventTime(event.timestamp, now) }],
      skipDuplicates: true,
    });
    if (added.count === 0) return { optedOut: true, confirmed: false };

    const number = await database.senderNumber.findFirst({
      where: { providerAccountId: event.providerAccountId },
      select: { id: true, phone: true },
    });
    try {
      await sender.send({
        senderNumber: { id: number?.id ?? null, phone: number?.phone ?? null },
        recipient: event.phone,
        text: OPT_OUT_CONFIRMATION,
        optOut: false,
        providerMessageId: null,
        recordSendAttempt: async () => {},
      });
      return { optedOut: true, confirmed: true };
    } catch (error) {
      // The opt-out stands even when the confirmation can't go out.
      console.error("[INCOMING_EVENTS] Opt-out confirmation failed:", error);
      return { optedOut: true, confirmed: false };
    }
  }

  /**
   * Keeps what the provider said about the connection. A reconnect loop repeats
   * the same events for hours, so a repeat within the window bumps its row.
   */
  async function recordConnection(event: Extract<IncomingEvent, { kind: "connection" }>) {
    const at = now();
    const code = event.code ?? null;
    const reason = event.reason ?? null;
    const repeated = await database.senderConnectionEvent.findFirst({
      where: {
        providerAccountId: event.providerAccountId,
        state: event.state,
        code,
        reason,
        lastSeenAt: { gte: new Date(at.getTime() - CONNECTION_REPEAT_WINDOW_MS) },
      },
      orderBy: { lastSeenAt: "desc" },
      select: { id: true },
    });
    if (repeated) {
      await database.senderConnectionEvent.update({
        where: { id: repeated.id },
        data: { lastSeenAt: at, repeats: { increment: 1 } },
      });
      return { recorded: false };
    }

    const number = await database.senderNumber.findFirst({
      where: { providerAccountId: event.providerAccountId },
      select: { phone: true },
    });
    await database.senderConnectionEvent.create({
      data: {
        providerAccountId: event.providerAccountId,
        phone: number?.phone ?? null,
        state: event.state,
        code,
        reason,
        banExpiresAt: event.banSeconds ? new Date(at.getTime() + event.banSeconds * 1000) : null,
        firstSeenAt: at,
        lastSeenAt: at,
      },
    });
    if (event.state !== "connected" && event.state !== "disconnected") {
      console.warn("[INCOMING_EVENTS] Número de envio connection:", {
        phone: number?.phone ?? null,
        state: event.state,
        code,
        reason,
        banSeconds: event.banSeconds ?? null,
      });
    }
    return { recorded: true };
  }

  return {
    async handle(event: IncomingEvent) {
      if (event.kind === "opt-out") return { kind: event.kind, ...(await applyOptOut(event)) };
      if (event.kind === "connection") return { kind: event.kind, state: event.state, ...(await recordConnection(event)) };
      await applyStatus(event);
      return { kind: event.kind, messageIds: event.messageIds, status: event.status };
    },
  };
}
