/**
 * Send preparation: the one place that decides who gets a Modelo's message and
 * what it says. The Confira step previews its output and Campaign creation
 * stores it, so what the Operator reviews is exactly what is sent.
 *
 * lib/prepare-send.ts is the pure core. This module loads the Template, the
 * Blocklist and the Sending Cap around it, so it is server-only.
 */

import type { PrismaClient } from "@prisma/client";

import { prepareSend } from "@/lib/prepare-send";
import { validatePhone } from "@/lib/phone-validator";
import { sharedValuesProblem } from "@/lib/shared-value";
import {
  getSendingCaps,
  readRemainingDailyBudget,
  type SendingCaps,
} from "@/lib/sending-caps";
import type { SendPreparation, SendPreparationInput } from "@/types/envio";

export type SendPreparationErrorCode = "template_not_found" | "template_not_approved" | "invalid_shared_value";

export class SendPreparationError extends Error {
  constructor(
    readonly code: SendPreparationErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "SendPreparationError";
  }
}

export type SendPreparationDependencies = {
  readonly database: Pick<PrismaClient, "template" | "blocklist" | "message" | "senderNumber" | "warmUp">;
  /** Injected in tests; defaults to the installation's Sending Cap. */
  readonly caps?: SendingCaps;
  readonly now?: () => Date;
  /**
   * Asks the provider which of these normalized phones have no WhatsApp
   * (MessageSender.findWithoutWhatsApp). Absent when the provider can't check.
   */
  readonly findWithoutWhatsApp?: (phones: readonly string[]) => Promise<ReadonlySet<string>>;
};

/**
 * Phones the provider says have no WhatsApp, among the Planilha's valid,
 * unblocked ones. A failed check leaves the set empty: Confira then says
 * nothing, and the send itself refuses such a Recipient.
 */
async function phonesWithoutWhatsApp(
  find: SendPreparationDependencies["findWithoutWhatsApp"],
  input: SendPreparationInput,
  blockedPhones: ReadonlySet<string>,
  capacity: number,
): Promise<ReadonlySet<string>> {
  if (!find) return new Set();
  // Only as many numbers as the Envio can send, in row order: every lookup goes
  // through the organization's number, and mass lookups put it at risk of a ban.
  const candidates = new Set<string>();
  for (const row of input.rows) {
    if (candidates.size >= capacity) break;
    const validation = validatePhone(row[input.phoneColumn] ?? "");
    if (validation.isValid && !blockedPhones.has(validation.normalized)) candidates.add(validation.normalized);
  }
  if (candidates.size === 0) return new Set();
  try {
    return await find([...candidates]);
  } catch {
    return new Set();
  }
}

export function createSendPreparation({ database, caps, now, findWithoutWhatsApp }: SendPreparationDependencies) {
  return {
    async prepare(input: SendPreparationInput): Promise<SendPreparation> {
      const sharedValueRefusal = sharedValuesProblem(input.sharedValues ?? {});
      if (sharedValueRefusal) throw new SendPreparationError("invalid_shared_value", sharedValueRefusal);

      const template = await database.template.findFirst({
        where: { id: input.templateId, archivedAt: null },
        select: { approvalStatus: true, body: true },
      });
      if (!template) {
        throw new SendPreparationError("template_not_found", "Modelo de mensagem não encontrado");
      }
      if (template.approvalStatus !== "APPROVED") {
        throw new SendPreparationError(
          "template_not_approved",
          "Este modelo ainda não foi aprovado e não pode ser enviado",
        );
      }

      const activeCaps = caps ?? getSendingCaps();
      const [blocklist, remainingToday] = await Promise.all([
        database.blocklist.findMany({ select: { phone: true } }),
        readRemainingDailyBudget(database, { caps: activeCaps, now: now?.() }),
      ]);

      const blockedPhones = new Set(blocklist.map((entry) => entry.phone));
      return prepareSend({
        template,
        rows: input.rows,
        phoneColumn: input.phoneColumn,
        columnMapping: input.columnMapping,
        sharedValues: input.sharedValues,
        blockedPhones,
        withoutWhatsApp: await phonesWithoutWhatsApp(
          findWithoutWhatsApp,
          input,
          blockedPhones,
          Math.max(0, Math.min(activeCaps.perCampaign, remainingToday)),
        ),
        sendingCap: { perCampaign: activeCaps.perCampaign, remainingToday },
      });
    },
  };
}

export type SendPreparer = ReturnType<typeof createSendPreparation>;
