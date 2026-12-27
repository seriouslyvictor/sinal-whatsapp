import type { IncomingMessageStatus } from "@/lib/incoming-events";

export type StoredMessageStatus =
  | "PENDING"
  | "QUEUED"
  | IncomingMessageStatus
  | "SKIPPED";

export interface StoredMessage {
  id: string;
  campaignId: string;
  status: StoredMessageStatus;
}

export interface StatusMessageUpdate {
  status: IncomingMessageStatus;
  sentAt?: Date;
  deliveredAt?: Date;
  readAt?: Date;
  errorMessage?: string;
  /** Cleared on a reported failure: nothing was delivered, so a retry is a fresh send. */
  messageId?: null;
  sendAttemptedAt?: null;
}

export interface StatusCampaignIncrements {
  /** -1 when a sent Message turns out not to have been delivered. */
  sent: -1 | 0 | 1;
  delivered: 0 | 1;
  read: 0 | 1;
  failed: 0 | 1;
}

export interface MessageStatusTransaction {
  findMessageByProviderId(
    messageId: string,
  ): Promise<StoredMessage | null>;
  compareAndSetMessage(
    id: string,
    expectedStatus: StoredMessageStatus,
    update: StatusMessageUpdate,
  ): Promise<boolean>;
  incrementCampaign(
    campaignId: string,
    increments: StatusCampaignIncrements,
  ): Promise<void>;
}

export interface MessageStatusStore {
  transaction<T>(
    work: (transaction: MessageStatusTransaction) => Promise<T>,
  ): Promise<T>;
}

const STATUS_RANK: Record<StoredMessageStatus, number> = {
  PENDING: 0,
  QUEUED: 1,
  SENT: 2,
  DELIVERED: 3,
  READ: 4,
  FAILED: -1,
  SKIPPED: -1,
};

const MAX_CAS_ATTEMPTS = 8;

type Transition = {
  update: StatusMessageUpdate;
  increments: StatusCampaignIncrements;
};

/** Delivery can fail until it is confirmed; a failure reported after that is ignored. */
function failure(currentStatus: StoredMessageStatus, reason: string | undefined): Transition | null {
  if (currentStatus !== "QUEUED" && currentStatus !== "SENT") return null;
  return {
    update: { status: "FAILED", errorMessage: reason ?? "Não entregue", messageId: null, sendAttemptedAt: null },
    increments: { sent: currentStatus === "SENT" ? -1 : 0, delivered: 0, read: 0, failed: 1 },
  };
}

function transition(
  currentStatus: StoredMessageStatus,
  nextStatus: IncomingMessageStatus,
  occurredAt: Date,
  reason?: string,
): Transition | null {
  if (nextStatus === "FAILED") return failure(currentStatus, reason);

  const currentRank = STATUS_RANK[currentStatus];
  const nextRank = STATUS_RANK[nextStatus];
  if (currentStatus === "FAILED" || currentStatus === "SKIPPED" || currentRank >= nextRank) return null;

  const update: StatusMessageUpdate = { status: nextStatus };
  const increments: StatusCampaignIncrements = {
    sent: 0,
    delivered: 0,
    read: 0,
    failed: 0,
  };
  if (currentRank < STATUS_RANK.SENT && nextRank >= STATUS_RANK.SENT) {
    update.sentAt = occurredAt;
    increments.sent = 1;
  }
  if (
    currentRank < STATUS_RANK.DELIVERED &&
    nextRank >= STATUS_RANK.DELIVERED
  ) {
    update.deliveredAt = occurredAt;
    increments.delivered = 1;
  }
  if (currentRank < STATUS_RANK.READ && nextRank >= STATUS_RANK.READ) {
    update.readAt = occurredAt;
    increments.read = 1;
  }

  return { update, increments };
}

export async function applyMessageStatus(
  store: MessageStatusStore,
  messageId: string,
  status: IncomingMessageStatus,
  occurredAt: Date,
  reason?: string,
): Promise<string | null> {
  for (let attempt = 0; attempt < MAX_CAS_ATTEMPTS; attempt += 1) {
    const result = await store.transaction(async (transaction) => {
      const current = await transaction.findMessageByProviderId(messageId);
      if (!current) return { kind: "missing" } as const;

      const planned = transition(current.status, status, occurredAt, reason);
      if (!planned) {
        return { kind: "settled", campaignId: current.campaignId } as const;
      }

      const updated = await transaction.compareAndSetMessage(
        current.id,
        current.status,
        planned.update,
      );
      if (!updated) return { kind: "retry" } as const;

      await transaction.incrementCampaign(
        current.campaignId,
        planned.increments,
      );
      return { kind: "settled", campaignId: current.campaignId } as const;
    });

    if (result.kind === "missing") return null;
    if (result.kind === "settled") return result.campaignId;
  }

  throw new Error(
    `Message ${messageId} status changed concurrently too many times`,
  );
}
