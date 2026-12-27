/**
 * Campaign intake: turns a Modelo, a Planilha and a mapping into a DRAFT Envio.
 * It holds no rules of its own: who is ready and what they are sent comes from
 * send preparation, the same code the Confira step previews with.
 */

import { CampaignStatus, MessageStatus, Prisma, type PrismaClient } from "@prisma/client";

import { saveBlocker } from "@/lib/envio-wizard-view";
import {
  createSendPreparation,
  SendPreparationError,
  type SendPreparationDependencies,
} from "@/lib/send-preparation";
import type { CreateEnvioRequest, SendPreparation } from "@/types/envio";
import type { SenderNumbers } from "@/lib/sender-numbers";
import { SenderConnectionError } from "@/lib/sender-connection-adapter";

export type CreateEnvioInput = CreateEnvioRequest & {
  /** The account creating the Envio (the shared account for now). */
  createdBy: string;
};

export type CreateEnvioResult =
  | {
      ok: true;
      campaign: { id: string; name: string; status: "DRAFT"; totalContacts: number };
      preparation: SendPreparation;
    }
  | { ok: false; reason: "nothing_ready" | "over_sending_cap"; message: string; preparation: SendPreparation }
  | {
      ok: false;
      reason: "template_not_found" | "template_not_approved" | "invalid_shared_value" | "number_not_ready";
      message: string;
    };

export type CampaignIntakeDependencies = SendPreparationDependencies & {
  readonly database: SendPreparationDependencies["database"] & Pick<PrismaClient, "$transaction">;
  readonly senderNumbers: Pick<SenderNumbers, "assertReady">;
};

/** The Shared Values as sent (send preparation already refused blank ones), or DB null when there are none. */
function storedSharedValues(values: CreateEnvioRequest["sharedValues"]) {
  const entries = Object.entries(values ?? {}).map(([campo, value]) => [campo, value.trim()]);
  return entries.length > 0 ? Object.fromEntries(entries) : Prisma.DbNull;
}

export function createCampaignIntake(dependencies: CampaignIntakeDependencies) {
  const preparer = createSendPreparation(dependencies);
  const { database } = dependencies;

  return {
    async createEnvio(input: CreateEnvioInput): Promise<CreateEnvioResult> {
      let preparation: SendPreparation;
      try {
        preparation = await preparer.prepare(input);
      } catch (error) {
        if (error instanceof SendPreparationError) {
          return { ok: false, reason: error.code, message: error.message };
        }
        throw error;
      }

      const blocker = saveBlocker(preparation);
      if (blocker) {
        return {
          ok: false,
          reason: preparation.ready.length === 0 ? "nothing_ready" : "over_sending_cap",
          message: blocker,
          preparation,
        };
      }

      let senderNumber;
      try { senderNumber = await dependencies.senderNumbers.assertReady(); }
      catch (error) {
        if (error instanceof SenderConnectionError) return { ok: false, reason: "number_not_ready", message: error.message };
        throw error;
      }
      const campaign = await database.$transaction(async (transaction) => {
        // A Rascunho reopened at Confira is replaced, never duplicated. Only a
        // Rascunho goes: its Mensagens cascade, and it never had queue steps.
        if (input.replacesDraftId) {
          await transaction.campaign.deleteMany({ where: { id: input.replacesDraftId, status: CampaignStatus.DRAFT } });
        }
        const created = await transaction.campaign.create({
          data: {
            name: input.name.trim(),
            senderNumberId: senderNumber.id,
            senderPhone: senderNumber.phone,
            templateId: input.templateId,
            columnMapping: input.columnMapping,
            sharedValues: storedSharedValues(input.sharedValues),
            preparedByAssistant: input.preparedByAssistant ?? false,
            phoneColumn: input.phoneColumn,
            createdBy: input.createdBy,
            status: CampaignStatus.DRAFT,
            totalContacts: preparation.ready.length,
          },
        });
        await transaction.message.createMany({
          data: preparation.ready.map((recipient) => ({
            campaignId: created.id,
            phone: recipient.phone,
            customData: recipient.values,
            renderedMessage: recipient.renderedText,
            status: MessageStatus.PENDING,
          })),
        });
        return created;
      });

      return {
        ok: true,
        campaign: {
          id: campaign.id,
          name: campaign.name,
          status: "DRAFT",
          totalContacts: campaign.totalContacts,
        },
        preparation,
      };
    },
  };
}
