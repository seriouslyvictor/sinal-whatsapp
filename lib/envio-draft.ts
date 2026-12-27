/**
 * Reopening a Rascunho at Confira: its saved Destinatários become a Planilha
 * again, so Novo envio can open on Confira with them. The Planilha has one
 * column for the phone and one per Campo, already filled in, so no Campo is
 * left on Mesmo valor para todos. Server-side: it reads the database.
 */

import { CampaignStatus, type PrismaClient } from "@prisma/client";

import type { EnvioHandoff } from "@/types/envio";

const PHONE_COLUMN = "Telefone";

export type DraftHandoffResult =
  | { found: false }
  | { found: true; handoff: EnvioHandoff & { replacesDraftId: string }; name: string }
  | { found: true; handoff: null; name: string };

export async function readDraftHandoff(
  database: Pick<PrismaClient, "campaign" | "message">,
  campaignId: string,
): Promise<DraftHandoffResult> {
  const campaign = await database.campaign.findUnique({
    where: { id: campaignId },
    select: { id: true, name: true, status: true, templateId: true },
  });
  if (!campaign) return { found: false };
  // Only a Rascunho goes back to Confira; anything else has been sent or stopped.
  if (campaign.status !== CampaignStatus.DRAFT) return { found: true, handoff: null, name: campaign.name };

  const messages = await database.message.findMany({
    where: { campaignId },
    orderBy: { createdAt: "asc" },
    select: { phone: true, customData: true },
  });
  const campos: string[] = [];
  const rows = messages.map((message) => {
    const values = (message.customData ?? {}) as Record<string, string>;
    for (const campo of Object.keys(values)) if (!campos.includes(campo)) campos.push(campo);
    return { [PHONE_COLUMN]: message.phone, ...values };
  });
  return {
    found: true,
    name: campaign.name,
    handoff: {
      replacesDraftId: campaign.id,
      templateId: campaign.templateId,
      sharedValues: {},
      planilha: {
        fileName: campaign.name,
        headers: [PHONE_COLUMN, ...campos],
        rows,
        phoneColumn: PHONE_COLUMN,
        columnMapping: Object.fromEntries(campos.map((campo) => [campo, campo])),
      },
    },
  };
}
