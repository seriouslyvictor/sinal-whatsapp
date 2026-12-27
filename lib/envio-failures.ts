/**
 * What a Falhou Envio's failed Mensagens can still do. Server-side: it reads the database.
 */

import { MessageStatus, type PrismaClient } from "@prisma/client";

import type { FailureBreakdown } from "@/lib/envio-tracking-view";

/** Same rule as the executor's restart of a FAILED Campaign: unreachable and unconfirmed Mensagens stay failed. */
export async function readFailureBreakdown(
  database: Pick<PrismaClient, "message">,
  campaignId: string,
): Promise<FailureBreakdown> {
  const failed = { campaignId, status: MessageStatus.FAILED };
  const unconfirmed = { sendAttemptedAt: { not: null }, messageId: null };
  const [retryable, unreachable, unconfirmedCount] = await Promise.all([
    database.message.count({ where: { ...failed, recipientUnreachable: false, NOT: unconfirmed } }),
    database.message.count({ where: { ...failed, recipientUnreachable: true } }),
    database.message.count({ where: { ...failed, recipientUnreachable: false, ...unconfirmed } }),
  ]);
  return { retryable, unreachable, unconfirmed: unconfirmedCount };
}
