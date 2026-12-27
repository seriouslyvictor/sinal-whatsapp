import {
  CampaignStatus,
  MessageStatus,
  type Prisma,
  type PrismaClient,
} from "@prisma/client";

import {
  illegalCampaignTransitionMessage,
  isLegalCampaignTransition,
} from "@/lib/campaign-transitions";
import {
  MessageNotSentError,
  MessageSenderConnectionError,
  RecipientUnreachableError,
  typingSeconds,
  type MessageSender,
} from "@/lib/message-sender";
import { pickGapSeconds } from "@/lib/pacing";
import { NOTICES_CARRY_OPT_OUT } from "@/lib/opt-out";
import {
  TemplateImageError,
  templateHasImage,
  templateImage,
} from "@/lib/template-image";
import {
  createTemplateImageCache,
  type TemplateImageCache,
} from "@/lib/template-image-cache";
import { getMessageSender } from "@/lib/messaging-provider";
import { getPrisma } from "@/lib/prisma";
import { applyHeldStatuses } from "@/lib/incoming-events";

const CAMPAIGN_LOCK_NAMESPACE = "sinal:campaign:";
const BLOCKLIST_BATCH_SIZE = 50;

/**
 * A send was attempted but its provider id never came back, so it may have
 * reached the Recipient. Such a Message is never sent again (MessageSender's
 * recordSendAttempt).
 */
const UNCONFIRMED = { sendAttemptedAt: { not: null }, messageId: null } satisfies Prisma.MessageWhereInput;

export const UNCONFIRMED_SEND_MESSAGE =
  "Não foi possível confirmar a entrega. O Destinatário pode ter recebido a Mensagem: confira com ele antes de enviar de novo.";

type Transaction = Prisma.TransactionClient;

/**
 * "sender_disconnected" means the Envio can go on once the number is paired
 * again, so the runner pauses it; "connection_mismatch" (another number is
 * paired now) fails it.
 */
function connectionFailure(error: MessageSenderConnectionError) {
  return error.reason === "disconnected"
    ? new CampaignExecutionError("sender_disconnected", error.message, 409)
    : new CampaignExecutionError("connection_mismatch", error.message, 409);
}

/** A Message's Campo values (`customData`, Campo name to value) as the strings the Template takes. */
function campoValues(customData: Prisma.JsonValue): Record<string, string> {
  if (!customData || typeof customData !== "object" || Array.isArray(customData)) return {};
  return Object.fromEntries(
    Object.entries(customData).filter((entry): entry is [string, string] => typeof entry[1] === "string"),
  );
}

export type CampaignExecutorDatabase = Pick<
  PrismaClient,
  "$transaction" | "campaign" | "message" | "template"
>;

/**
 * Dependencies are read on every call, never at construction, so the default
 * sender can resolve lazily: a missing provider configuration still surfaces
 * inside the send attempt and fails the Message, as it always has.
 */
export type CampaignExecutorDependencies = {
  readonly database: CampaignExecutorDatabase;
  readonly sender: MessageSender;
  readonly now?: () => Date;
  /** Draws the gap between two sends from the Pacing range; defaults to Math.random. */
  readonly random?: () => number;
  /** Defaults to NOTICES_CARRY_OPT_OUT; tests turn it on to reach the opt-out button path. */
  readonly noticesCarryOptOut?: boolean;
  /** Bounded cache for validated Template images; defaults to one cache per executor. */
  readonly templateImageCache?: TemplateImageCache;
};

export type CampaignClaim =
  | {
      state: "claimed";
      campaignId: string;
      messageId: string;
    }
  | {
      state: "waiting";
      campaignId: string;
      waitSeconds: number;
      reason: "in_flight" | "retry_delay" | "sender_pacing";
    }
  | {
      state: "paused" | "cancelled" | "completed" | "stopped";
      campaignId: string;
    };

export type SendClaimedHooks = {
  /** Called as soon as "digitando…" fails, before the send; the send goes ahead regardless. */
  readonly onTypingFailed?: (error: string) => Promise<void>;
};

export function createCampaignExecutor(dependencies: CampaignExecutorDependencies) {
  const now = () => dependencies.now?.() ?? new Date();
  const imageCache = dependencies.templateImageCache ?? createTemplateImageCache();

  async function lockCampaign(transaction: Transaction, campaignId: string) {
    await transaction.$executeRaw`
      SELECT pg_advisory_xact_lock(
        hashtext(${`${CAMPAIGN_LOCK_NAMESPACE}${campaignId}`})
      )
    `;
  }

  /**
   * Takes the Número de envio's next send slot for this claim. Every Envio on
   * the number shares the slot, so Envios running at once can't multiply its
   * send rate. Returns the seconds still to wait, or 0 once the slot is taken.
   */
  async function reserveSenderSlot(transaction: Transaction, senderNumberId: string | null): Promise<number> {
    if (!senderNumberId) return 0;
    await transaction.$queryRaw`SELECT id FROM sender_numbers WHERE id = ${senderNumberId} FOR UPDATE`;
    const number = await transaction.senderNumber.findUnique({
      where: { id: senderNumberId },
      select: { nextSendAt: true },
    });
    if (!number) return 0;
    const remainingMs = (number.nextSendAt?.getTime() ?? 0) - now().getTime();
    if (remainingMs > 0) return Math.max(1, Math.ceil(remainingMs / 1000));
    // The gap starts now, at reservation: "digitando…" and the send both happen inside it.
    const gapSeconds = pickGapSeconds(dependencies.sender.capabilities.pacing, dependencies.random);
    await transaction.senderNumber.update({
      where: { id: senderNumberId },
      data: { nextSendAt: new Date(now().getTime() + gapSeconds * 1000) },
    });
    return 0;
  }

  async function findBlockedPhones(
    transaction: Transaction,
    phones: string[],
  ): Promise<Set<string>> {
    const uniquePhones = [...new Set(phones)];
    if (uniquePhones.length === 0) return new Set();
    if (uniquePhones.length === 1) {
      const entry = await transaction.blocklist.findUnique({
        where: { phone: uniquePhones[0] },
        select: { phone: true },
      });
      return entry ? new Set([entry.phone]) : new Set();
    }
    const blocked = await transaction.blocklist.findMany({
      where: { phone: { in: uniquePhones } },
      select: { phone: true },
    });
    return new Set(blocked.map((entry) => entry.phone));
  }

  async function markBlockedMessagesSkipped(
    transaction: Transaction,
    campaignId: string,
    blockedCandidates: { id: string; status: MessageStatus }[],
  ): Promise<number> {
    if (blockedCandidates.length === 0) return 0;
    const idsByStatus = new Map<MessageStatus, string[]>();
    for (const candidate of blockedCandidates) {
      const ids = idsByStatus.get(candidate.status);
      if (ids) ids.push(candidate.id);
      else idsByStatus.set(candidate.status, [candidate.id]);
    }
    let skipped = 0;
    let failed = 0;
    for (const [status, ids] of idsByStatus) {
      const updated = await transaction.message.updateMany({
        where: { id: { in: ids }, status },
        data: { status: MessageStatus.SKIPPED, skipReason: "BLOCKLISTED", errorMessage: null },
      });
      skipped += updated.count;
      if (status === MessageStatus.FAILED) failed += updated.count;
    }
    if (skipped > 0) {
      await transaction.campaign.update({
        where: { id: campaignId },
        data: { skippedCount: { increment: skipped }, failedCount: { decrement: failed } },
      });
    }
    return skipped;
  }

  async function findNextUnblockedMessage(
    transaction: Transaction,
    campaignId: string,
    where: Prisma.MessageWhereInput,
    orderBy: Prisma.MessageOrderByWithRelationInput,
  ) {
    let take = 1;
    while (true) {
      const candidates = await transaction.message.findMany({
        where,
        orderBy,
        take,
      });
      if (candidates.length === 0) return null;

      const blockedPhones = await findBlockedPhones(
        transaction,
        candidates.map((candidate) => candidate.phone),
      );

      const blockedCandidates: { id: string; status: MessageStatus }[] = [];
      let nextUnblocked: (typeof candidates)[number] | null = null;
      for (const candidate of candidates) {
        if (blockedPhones.has(candidate.phone)) {
          blockedCandidates.push({ id: candidate.id, status: candidate.status });
        } else if (!nextUnblocked) {
          nextUnblocked = candidate;
        }
      }

      if (blockedCandidates.length > 0) {
        await markBlockedMessagesSkipped(transaction, campaignId, blockedCandidates);
      }

      if (nextUnblocked) {
        return nextUnblocked;
      }

      if (candidates.length < take) {
        return null;
      }

      take = BLOCKLIST_BATCH_SIZE;
    }
  }

  async function initializeCampaignExecution(
    campaignId: string,
    runId: string,
  ) {
    return dependencies.database.$transaction(async (transaction) => {
      await lockCampaign(transaction, campaignId);

      const campaign = await transaction.campaign.findUnique({
        where: { id: campaignId },
      });
      if (!campaign) {
        throw new CampaignExecutionError("campaign_not_found", "Campaign not found", 404);
      }

      // Campaign control checks this before handing off; re-checking under
      // the lock keeps two concurrent starts from both initializing.
      if (!isLegalCampaignTransition("start", campaign.status)) {
        throw new CampaignExecutionError(
          "invalid_campaign_state",
          illegalCampaignTransitionMessage("start", campaign.status),
          409,
        );
      }

      if (campaign.status === CampaignStatus.FAILED) {
        await transaction.message.updateMany({
          where: { campaignId, status: MessageStatus.FAILED, recipientUnreachable: false, NOT: UNCONFIRMED },
          data: {
            status: MessageStatus.PENDING,
            retryCount: 0,
            lastRetryAt: null,
            errorMessage: null,
            messageId: null,
            sendAttemptedAt: null,
          },
        });
      }

      await transaction.message.updateMany({
        where: { campaignId, status: MessageStatus.QUEUED },
        data: { status: MessageStatus.PENDING },
      });

      const pendingCount = await transaction.message.count({
        where: { campaignId, status: MessageStatus.PENDING },
      });
      // A PAUSED Campaign always resumes: its run retries what is left or completes
      // it. Refusing would leave one whose last step was lost PAUSED forever.
      if (pendingCount === 0 && campaign.status !== CampaignStatus.PAUSED) {
        throw new CampaignExecutionError(
          "no_pending_messages",
          "Campaign has no pending messages",
          409,
        );
      }

      // Unconfirmed sends stay failed through a restart, so they keep counting.
      const stillFailed = campaign.status === CampaignStatus.FAILED
        ? await transaction.message.count({ where: { campaignId, status: MessageStatus.FAILED } })
        : null;
      const updated = await transaction.campaign.update({
        where: { id: campaignId },
        data: {
          status: CampaignStatus.RUNNING,
          startedAt: campaign.startedAt ?? now(),
          completedAt: null,
          runId,
          ...(stillFailed !== null ? { failedCount: stillFailed } : {}),
        },
      });

      return {
        campaignId: updated.id,
        status: updated.status,
        pendingCount,
        autoRetry: updated.autoRetry,
        maxRetries: updated.maxRetries,
        retryDelayMinutes: updated.retryDelay,
      };
    });
  }

  /**
   * Hands a RUNNING Campaign whose run lost its steps to a fresh run. Only when
   * it is still on `staleRunId`: a Campaign that was paused, finished or
   * restarted meanwhile is left as it is. Messages the lost run picked up go
   * back to PENDING; the send path still refuses to repeat an unconfirmed attempt.
   */
  async function recoverCampaignExecution(
    campaignId: string,
    staleRunId: string,
    runId: string,
  ): Promise<boolean> {
    return dependencies.database.$transaction(async (transaction) => {
      await lockCampaign(transaction, campaignId);
      const moved = await transaction.campaign.updateMany({
        where: { id: campaignId, status: CampaignStatus.RUNNING, runId: staleRunId },
        data: { runId },
      });
      if (moved.count === 0) return false;
      await transaction.message.updateMany({
        where: { campaignId, status: MessageStatus.QUEUED },
        data: { status: MessageStatus.PENDING },
      });
      return true;
    });
  }

  async function claimNextCampaignMessage(
    campaignId: string,
    runId: string,
  ): Promise<CampaignClaim> {
    return dependencies.database.$transaction(async (transaction) => {
      await lockCampaign(transaction, campaignId);

      const campaign = await transaction.campaign.findUnique({
        where: { id: campaignId },
      });
      if (!campaign) {
        throw new CampaignExecutionError("campaign_not_found", "Campaign not found", 404);
      }

      if (campaign.status !== CampaignStatus.RUNNING) {
        const state =
          campaign.status === CampaignStatus.PAUSED
            ? "paused"
            : campaign.status === CampaignStatus.CANCELLED
              ? "cancelled"
              : campaign.status === CampaignStatus.COMPLETED
                ? "completed"
                : "stopped";
        return { state, campaignId };
      }

      if (campaign.runId !== runId) {
        return { state: "stopped", campaignId };
      }

      let message = await findNextUnblockedMessage(
        transaction,
        campaignId,
        { campaignId, status: MessageStatus.PENDING },
        { createdAt: "asc" },
      );

      if (!message && campaign.autoRetry) {
        const retryable = await findNextUnblockedMessage(
          transaction,
          campaignId,
          {
            campaignId,
            status: MessageStatus.FAILED,
            retryCount: { lt: campaign.maxRetries },
            recipientUnreachable: false,
            NOT: UNCONFIRMED,
          },
          { lastRetryAt: "asc" },
        );

        if (retryable) {
          const eligibleAt =
            (retryable.lastRetryAt?.getTime() ?? 0) + campaign.retryDelay * 60_000;
          const remainingMs = eligibleAt - now().getTime();
          if (remainingMs > 0) {
            return {
              state: "waiting",
              campaignId,
              waitSeconds: Math.max(1, Math.ceil(remainingMs / 1000)),
              reason: "retry_delay",
            };
          }

          const senderWaitSeconds = await reserveSenderSlot(transaction, campaign.senderNumberId);
          if (senderWaitSeconds > 0) {
            return {
              state: "waiting",
              campaignId,
              waitSeconds: senderWaitSeconds,
              reason: "sender_pacing",
            };
          }

          const reclaimed = await transaction.message.updateMany({
            where: { id: retryable.id, status: MessageStatus.FAILED },
            data: {
              status: MessageStatus.QUEUED,
              errorMessage: null,
            },
          });
          if (reclaimed.count === 1) {
            await transaction.campaign.update({
              where: { id: campaignId },
              data: { failedCount: { decrement: 1 } },
            });
            message = { ...retryable, status: MessageStatus.QUEUED };
          }
        }
      }

      if (!message) {
        const inFlight = await transaction.message.count({
          where: { campaignId, status: MessageStatus.QUEUED },
        });
        if (inFlight > 0) {
          return {
            state: "waiting",
            campaignId,
            waitSeconds: 1,
            reason: "in_flight",
          };
        }

        await transaction.campaign.update({
          where: { id: campaignId },
          data: { status: CampaignStatus.COMPLETED, completedAt: now() },
        });
        return { state: "completed", campaignId };
      }

      if (message.status === MessageStatus.PENDING) {
        const senderWaitSeconds = await reserveSenderSlot(transaction, campaign.senderNumberId);
        if (senderWaitSeconds > 0) {
          return {
            state: "waiting",
            campaignId,
            waitSeconds: senderWaitSeconds,
            reason: "sender_pacing",
          };
        }
        const claimed = await transaction.message.updateMany({
          where: { id: message.id, status: MessageStatus.PENDING },
          data: { status: MessageStatus.QUEUED },
        });
        if (claimed.count !== 1) {
          return {
            state: "waiting",
            campaignId,
            waitSeconds: 1,
            reason: "in_flight",
          };
        }
      }

      return { state: "claimed", campaignId, messageId: message.id };
    });
  }

  async function sendClaimedCampaignMessage(
    messageId: string,
    hooks: SendClaimedHooks = {},
  ) {
    const prisma = dependencies.database;
    const message = await prisma.message.findUnique({
      where: { id: messageId },
      include: {
        campaign: {
          include: {
            template: {
              select: { id: true, name: true, imageType: true, updatedAt: true },
            },
          },
        },
      },
    });
    if (!message) {
      throw new CampaignExecutionError("message_not_found", "Message not found", 404);
    }

    const alreadySentStatuses: MessageStatus[] = [
      MessageStatus.SENT,
      MessageStatus.DELIVERED,
      MessageStatus.READ,
    ];
    if (alreadySentStatuses.includes(message.status)) {
      return {
        state: "already_sent" as const,
        campaignId: message.campaignId,
        messageId: message.id,
        providerMessageId: message.messageId,
      };
    }

    if (message.status === MessageStatus.SKIPPED) {
      return { state: "skipped" as const, campaignId: message.campaignId, messageId: message.id, reason: "blocklisted" };
    }

    if (message.campaign.status !== CampaignStatus.RUNNING) {
      if (message.status === MessageStatus.QUEUED) {
        await prisma.message.updateMany({
          where: { id: message.id, status: MessageStatus.QUEUED },
          data: { status: MessageStatus.PENDING },
        });
      }
      return {
        state: "skipped" as const,
        campaignId: message.campaignId,
        messageId: message.id,
        reason: `campaign_${message.campaign.status.toLowerCase()}`,
      };
    }

    if (message.status !== MessageStatus.QUEUED) {
      throw new CampaignExecutionError(
        "invalid_message_state",
        `Message cannot send from ${message.status}`,
        409,
      );
    }

    // A Recipient can opt out between claim and send, including during a worker retry.
    const skipped = await prisma.$transaction(async (transaction) => {
      await lockCampaign(transaction, message.campaignId);
      const current = await transaction.message.findUniqueOrThrow({
        where: { id: message.id },
        select: { status: true, phone: true },
      });
      if (current.status === MessageStatus.SKIPPED) return true;
      if (current.status !== MessageStatus.QUEUED) return false;
      const blockedPhones = await findBlockedPhones(transaction, [current.phone]);
      if (!blockedPhones.has(current.phone)) return false;
      return (
        (await markBlockedMessagesSkipped(transaction, message.campaignId, [
          { id: message.id, status: MessageStatus.QUEUED },
        ])) > 0
      );
    });
    if (skipped) {
      return { state: "skipped" as const, campaignId: message.campaignId, messageId: message.id, reason: "blocklisted" };
    }

    if (message.sendAttemptedAt && !message.messageId) {
      // The attempt before a crash may have gone out; sending again could deliver twice.
      await prisma.$transaction(async (transaction) => {
        const failed = await transaction.message.updateMany({
          where: { id: message.id, status: MessageStatus.QUEUED },
          data: { status: MessageStatus.FAILED, errorMessage: UNCONFIRMED_SEND_MESSAGE, lastRetryAt: now() },
        });
        if (failed.count === 1) {
          await transaction.campaign.update({ where: { id: message.campaignId }, data: { failedCount: { increment: 1 } } });
        }
      });
      return { state: "unconfirmed" as const, campaignId: message.campaignId, messageId: message.id };
    }

    const sender = dependencies.sender;
    const senderNumber = { id: message.campaign.senderNumberId, phone: message.campaign.senderPhone };
    let connection;
    try {
      connection = await sender.assertConnection(senderNumber);
    } catch (error) {
      if (error instanceof MessageSenderConnectionError) throw connectionFailure(error);
      throw error;
    }

    let recordedAttempt = false;
    let attemptedWithoutId = false;
    try {
      // Inside the try: a Template whose image is unusable fails this Message and is
      // never sent as plain text. Loaded lazily after all early-return guards and
      // cached per (template.id, updatedAt) so a campaign reads imageData once.
      const template = message.campaign.template;
      const image = templateHasImage(template)
        ? await imageCache.getOrLoad(template, async () => {
            const row = await prisma.template.findUnique({
              where: { id: template.id },
              select: { imageData: true, imageType: true },
            });
            if (!row) throw new TemplateImageError();
            const validated = templateImage(row);
            if (!validated) throw new TemplateImageError();
            return validated;
          })
        : null;
      // "digitando…" sits inside the gap reserved at claim time. Skipped on a retry that
      // already has a provider id: that Message may have gone out, so the retry only needs
      // the send repeated safely. A failed presence call never stops the send unless the
      // sender number itself disconnected.
      if (sender.capabilities.typingIndicator && sender.showTyping && !message.messageId) {
        try {
          await sender.showTyping({
            senderNumber,
            connection,
            recipient: message.phone,
            seconds: typingSeconds(message.renderedMessage ?? ""),
          });
        } catch (error) {
          if (error instanceof MessageSenderConnectionError) throw error;
          // Reported now, before the send: the send may still fail, and this must not be lost.
          try {
            await hooks.onTypingFailed?.(error instanceof Error ? error.message : String(error));
          } catch {
            // A failing report never stops the send.
          }
        }
      }
      const providerMessageId = await sender.send({
        senderNumber,
        connection,
        recipient: message.phone,
        text: message.renderedMessage ?? "",
        template: { name: message.campaign.template.name, values: campoValues(message.customData) },
        image: image ?? undefined,
        optOut: dependencies.noticesCarryOptOut ?? NOTICES_CARRY_OPT_OUT,
        providerMessageId: message.messageId,
        recordSendAttempt: async (preassignedId) => {
          const recorded = await prisma.message.updateMany({
            where: { id: message.id, status: MessageStatus.QUEUED, messageId: null },
            data: { sendAttemptedAt: now(), ...(preassignedId ? { messageId: preassignedId } : {}) },
          });
          if (recorded.count !== 1) {
            throw new Error("Message was no longer claimable while recording the send attempt");
          }
          recordedAttempt = true;
          attemptedWithoutId = !preassignedId;
        },
      });

      await prisma.$transaction(async (transaction) => {
        const updated = await transaction.message.updateMany({
          where: { id: message.id, status: MessageStatus.QUEUED },
          data: {
            status: MessageStatus.SENT,
            messageId: providerMessageId,
            sentAt: now(),
            errorMessage: null,
          },
        });
        if (updated.count === 1) {
          await transaction.campaign.update({
            where: { id: message.campaignId },
            data: { sentCount: { increment: 1 } },
          });
          // A delivered/read/failed webhook may have beaten this id (docs/architecture.md).
          await applyHeldStatuses(transaction, providerMessageId);
        }
      });

      return {
        state: "sent" as const,
        campaignId: message.campaignId,
        messageId: message.id,
        providerMessageId,
      };
    } catch (error) {
      if (error instanceof MessageSenderConnectionError && error.reason === "disconnected") {
        // Nothing went out and the Recipient did nothing wrong: the Message goes back to
        // PENDING, uncounted, and is sent once the number is paired and the Envio resumed.
        await prisma.message.updateMany({
          where: { id: message.id, status: MessageStatus.QUEUED },
          data: {
            status: MessageStatus.PENDING,
            ...(recordedAttempt ? { sendAttemptedAt: null, messageId: null } : {}),
          },
        });
        throw connectionFailure(error);
      }
      // The provider answered with a refusal, so the attempt never reached the Recipient.
      const refused = error instanceof MessageNotSentError || error instanceof MessageSenderConnectionError;
      const unconfirmed = attemptedWithoutId && !refused;
      await prisma.$transaction(async (transaction) => {
        const failed = await transaction.message.updateMany({
          where: { id: message.id, status: MessageStatus.QUEUED },
          data: {
            status: MessageStatus.FAILED,
            errorMessage: unconfirmed
              ? UNCONFIRMED_SEND_MESSAGE
              : error instanceof Error ? error.message : "Unknown send error",
            ...(refused && attemptedWithoutId ? { sendAttemptedAt: null } : {}),
            retryCount: error instanceof MessageNotSentError && !error.retryable
              ? message.campaign.maxRetries
              : { increment: 1 },
            ...(error instanceof RecipientUnreachableError ? { recipientUnreachable: true } : {}),
            lastRetryAt: now(),
          },
        });
        if (failed.count === 1) {
          await transaction.campaign.update({
            where: { id: message.campaignId },
            data: { failedCount: { increment: 1 } },
          });
        }
      });
      // Only this Recipient can never be reached, so the Envio goes on to the next one.
      if (error instanceof RecipientUnreachableError) {
        return {
          state: "refused" as const,
          campaignId: message.campaignId,
          messageId: message.id,
          reason: error.message,
        };
      }
      throw error;
    }
  }

  async function failClaimedCampaignMessage(
    messageId: string,
    errorMessage: string,
  ) {
    const prisma = dependencies.database;
    const message = await prisma.message.findUnique({
      where: { id: messageId },
      select: { campaignId: true },
    });
    if (!message) {
      throw new CampaignExecutionError("message_not_found", "Message not found", 404);
    }

    const failed = await prisma.$transaction(async (transaction) => {
      const updated = await transaction.message.updateMany({
        where: { id: messageId, status: MessageStatus.QUEUED },
        data: {
          status: MessageStatus.FAILED,
          errorMessage,
          retryCount: { increment: 1 },
          lastRetryAt: now(),
        },
      });
      if (updated.count === 1) {
        await transaction.campaign.update({
          where: { id: message.campaignId },
          data: { failedCount: { increment: 1 } },
        });
      }
      return updated.count;
    });

    return {
      state: failed === 1 ? ("failed" as const) : ("unchanged" as const),
      campaignId: message.campaignId,
      messageId,
      errorMessage,
    };
  }

  async function failCampaignExecution(
    target: { campaignId?: string; runId: string },
    errorMessage: string,
  ) {
    const prisma = dependencies.database;
    const campaignId =
      target.campaignId ??
      (
        await prisma.campaign.findFirst({
          where: { runId: target.runId },
          select: { id: true },
        })
      )?.id;
    if (!campaignId) {
      return {
        campaignId: null,
        state: "not_found" as const,
        errorMessage,
      };
    }
    return prisma.$transaction(async (transaction) => {
      await lockCampaign(transaction, campaignId);
      const campaign = await transaction.campaign.findUnique({
        where: { id: campaignId },
        select: { runId: true },
      });
      if (!campaign || campaign.runId !== target.runId) {
        return { count: 0 };
      }
      await transaction.message.updateMany({
        where: { campaignId, status: MessageStatus.QUEUED },
        data: { status: MessageStatus.PENDING },
      });
      return transaction.campaign.updateMany({
        where: { id: campaignId, status: CampaignStatus.RUNNING },
        data: {
          status: CampaignStatus.FAILED,
          completedAt: now(),
        },
      });
    }).then((result) => ({
      campaignId,
      state: result.count === 1 ? ("failed" as const) : ("unchanged" as const),
      errorMessage,
    }));
  }

  /**
   * Pauses a RUNNING Campaign that lost its Número de envio, while it is still
   * on `runId`. Claimed Messages go back to PENDING; Continuar picks the
   * Campaign up from there once the number is paired again.
   */
  async function pauseCampaignExecution(target: { campaignId: string; runId: string }) {
    const { campaignId, runId } = target;
    const paused = await dependencies.database.$transaction(async (transaction) => {
      await lockCampaign(transaction, campaignId);
      const moved = await transaction.campaign.updateMany({
        where: { id: campaignId, status: CampaignStatus.RUNNING, runId },
        data: { status: CampaignStatus.PAUSED },
      });
      if (moved.count === 1) {
        await transaction.message.updateMany({
          where: { campaignId, status: MessageStatus.QUEUED },
          data: { status: MessageStatus.PENDING },
        });
      }
      return moved.count === 1;
    });
    return { campaignId, state: paused ? ("paused" as const) : ("unchanged" as const) };
  }

  return {
    initializeCampaignExecution,
    recoverCampaignExecution,
    claimNextCampaignMessage,
    sendClaimedCampaignMessage,
    failClaimedCampaignMessage,
    failCampaignExecution,
    pauseCampaignExecution,
  };
}

export type CampaignExecutor = ReturnType<typeof createCampaignExecutor>;

const defaultExecutor = createCampaignExecutor({
  get database() {
    return getPrisma();
  },
  get sender() {
    return getMessageSender();
  },
});

export const {
  initializeCampaignExecution,
  recoverCampaignExecution,
  claimNextCampaignMessage,
  sendClaimedCampaignMessage,
  failClaimedCampaignMessage,
  failCampaignExecution,
  pauseCampaignExecution,
} = defaultExecutor;

export class CampaignExecutionError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = "CampaignExecutionError";
  }
}
