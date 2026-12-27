import { Prisma, type CampaignStatus, type PrismaClient, type Template } from "@prisma/client";

import type { ApprovalMode } from "@/lib/message-sender";
import { getMetaCloudAPI } from "@/lib/meta-cloud-api";
import { createMetaTemplateApprovals, type TemplateApprovals } from "@/lib/meta-template-approval";
import { getMessageSender } from "@/lib/messaging-provider";
import { getPrisma } from "@/lib/prisma";
import {
  NAME_TAKEN,
  validateTemplateDraft,
  type TemplateDraft,
  type TemplateRuleViolation,
  type TemplateVariable,
} from "@/lib/template-rules";
import type { MessageImage } from "@/lib/message-image";
import { templateHasImage, templateImage } from "@/lib/template-image";
import { DEFAULT_TEMPLATE_TOPIC } from "@/lib/template-topics";
import type { TemplateSummary } from "@/types/template";

export type CreateTemplateResult =
  | { ok: true; template: TemplateSummary }
  | { ok: false; violations: TemplateRuleViolation[] };

/** An edit: the draft, with no image meaning "keep the current one" unless removeImage. */
export type TemplateEdit = TemplateDraft & { removeImage?: boolean };

export type UpdateTemplateResult = CreateTemplateResult | { ok: false; reason: "not_found" | "sending" };

// An Envio in these statuses may still send, reading the Template's image as it goes.
const UNFINISHED_ENVIO: CampaignStatus[] = ["DRAFT", "PENDING", "RUNNING", "PAUSED"];

export type DeleteTemplateResult =
  | { ok: true; outcome: "deleted" | "archived" }
  | { ok: false; reason: "not_found" };

export type TemplatesDependencies = {
  database: PrismaClient;
  approvalMode: ApprovalMode;
  /** Who approves under `external`; without it a Template stays pending. */
  approvals?: TemplateApprovals;
};

const EXTERNAL_EDIT: TemplateRuleViolation = {
  field: "body",
  code: "external_edit",
  message: "A Meta já recebeu este modelo. Para mudar o texto ou o nome, crie outro modelo.",
};
const EXTERNAL_IMAGE: TemplateRuleViolation = {
  field: "image",
  code: "external_image",
  message: "Modelos com imagem ainda não funcionam com a API oficial.",
};

// Everything but the image bytes, which only the image route and the worker read.
const OMIT_IMAGE_BYTES = { imageData: true } as const;

function toSummary(row: Omit<Template, "imageData">): TemplateSummary {
  return {
    id: row.id,
    name: row.name,
    body: row.body,
    variables: row.variables as TemplateVariable[],
    category: row.category,
    topic: row.topic,
    approvalStatus: row.approvalStatus,
    approvalSimulated: row.approvalSimulated,
    hasImage: templateHasImage(row),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function isDuplicateName(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002";
}

export function createTemplates({ database, approvalMode, approvals }: TemplatesDependencies) {
  /** Copies the provider's answers. The list still loads when the provider can't be reached. */
  async function syncApprovals(): Promise<void> {
    if (!approvals) return;
    try {
      const rows = await database.template.findMany({ where: { archivedAt: null }, select: { id: true, name: true, approvalStatus: true } });
      const statuses = await approvals.statuses(rows.map((row) => row.name));
      for (const row of rows) {
        const status = statuses.get(row.name);
        if (status && status !== row.approvalStatus) await database.template.update({ where: { id: row.id }, data: { approvalStatus: status } });
      }
    } catch (error) {
      console.warn({ event: "template_approval_sync_failed", message: error instanceof Error ? error.message : String(error) });
    }
  }

  async function listTemplates(): Promise<TemplateSummary[]> {
    await syncApprovals();
    const rows = await database.template.findMany({
      where: { archivedAt: null },
      orderBy: { name: "asc" },
      omit: OMIT_IMAGE_BYTES,
    });
    return rows.map(toSummary);
  }

  async function createTemplate(draft: TemplateDraft): Promise<CreateTemplateResult> {
    const violations = validateTemplateDraft(draft);
    if (violations.length > 0) return { ok: false, violations };

    if (approvals && draft.image) return { ok: false, violations: [EXTERNAL_IMAGE] };
    const simulated = approvalMode === "simulated";
    try {
      const row = await database.template.create({
        data: {
          name: draft.name,
          activeName: draft.name,
          body: draft.body,
          variables: draft.variables.map(({ name, example }) => ({ name, example })),
          topic: draft.topic ?? DEFAULT_TEMPLATE_TOPIC,
          approvalStatus: simulated ? "APPROVED" : "PENDING",
          approvalSimulated: simulated,
          ...(draft.image ? { imageData: Buffer.from(draft.image.bytes), imageType: draft.image.contentType } : {}),
        },
        omit: OMIT_IMAGE_BYTES,
      });
      if (approvals) {
        // Saved first: a name already used here never reaches the provider.
        const undo = () => database.template.delete({ where: { id: row.id } });
        const refusal = await approvals.submit(draft).catch(async (error) => { await undo(); throw error; });
        if (refusal) {
          await undo();
          return { ok: false, violations: [{ field: "body", code: "external_refused", message: refusal }] };
        }
      }
      return { ok: true, template: toSummary(row) };
    } catch (error) {
      if (isDuplicateName(error)) return { ok: false, violations: [NAME_TAKEN] };
      throw error;
    }
  }

  /** The Template's image, or null when it has none (or there is no such Template). */
  async function getTemplateImage(id: string): Promise<MessageImage | null> {
    const row = await database.template.findUnique({ where: { id }, select: { imageData: true, imageType: true } });
    return row ? templateImage(row) : null;
  }

  /**
   * Edits an active Template. Refused while an unfinished Envio uses it: the worker
   * reads the image at send time, so an edit would change a send halfway through.
   * A finished Envio is unaffected; its Messages keep the text they were rendered with.
   */
  async function updateTemplate(id: string, draft: TemplateEdit): Promise<UpdateTemplateResult> {
    const existing = await database.template.findFirst({ where: { id, archivedAt: null }, select: { id: true, name: true, body: true } });
    if (!existing) return { ok: false, reason: "not_found" };
    const sending = await database.campaign.count({ where: { templateId: id, status: { in: UNFINISHED_ENVIO } } });
    if (sending > 0) return { ok: false, reason: "sending" };

    const violations = validateTemplateDraft(draft);
    if (violations.length > 0) return { ok: false, violations };
    // Only the Assunto stays the app's own once the provider has the Template.
    if (approvals && (draft.name !== existing.name || draft.body !== existing.body)) return { ok: false, violations: [EXTERNAL_EDIT] };
    if (approvals && draft.image) return { ok: false, violations: [EXTERNAL_IMAGE] };

    try {
      const row = await database.template.update({
        where: { id },
        data: {
          name: draft.name,
          activeName: draft.name,
          body: draft.body,
          variables: draft.variables.map(({ name, example }) => ({ name, example })),
          topic: draft.topic ?? DEFAULT_TEMPLATE_TOPIC,
          ...(draft.image
            ? { imageData: Buffer.from(draft.image.bytes), imageType: draft.image.contentType }
            : draft.removeImage
              ? { imageData: null, imageType: null }
              : {}),
        },
        omit: OMIT_IMAGE_BYTES,
      });
      return { ok: true, template: toSummary(row) };
    } catch (error) {
      if (isDuplicateName(error)) return { ok: false, violations: [NAME_TAKEN] };
      throw error;
    }
  }

  /** Deletes the Template for good, or archives it when an Envio used it, so the Envio keeps its history. */
  async function deleteTemplate(id: string): Promise<DeleteTemplateResult> {
    const existing = await database.template.findFirst({ where: { id, archivedAt: null }, select: { id: true } });
    if (!existing) return { ok: false, reason: "not_found" };
    const used = (await database.campaign.count({ where: { templateId: id } })) > 0;
    if (used) {
      await database.template.update({ where: { id }, data: { archivedAt: new Date(), activeName: null } });
      return { ok: true, outcome: "archived" };
    }
    await database.template.delete({ where: { id } });
    return { ok: true, outcome: "deleted" };
  }

  return { listTemplates, createTemplate, updateTemplate, getTemplateImage, deleteTemplate };
}

export type Templates = ReturnType<typeof createTemplates>;

let templates: Templates | null = null;

/** The installation's Template module: approval follows the Messaging Provider. */
export function getTemplates(): Templates {
  if (!templates) {
    const { approvalMode } = getMessageSender().capabilities;
    // Meta is the only provider that approves Templates itself.
    const approvals = approvalMode === "external" ? createMetaTemplateApprovals(getMetaCloudAPI) : undefined;
    templates = createTemplates({ database: getPrisma(), approvalMode, approvals });
  }
  return templates;
}
