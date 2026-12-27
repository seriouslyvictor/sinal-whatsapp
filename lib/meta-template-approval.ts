/**
 * Template Approval on Meta: a Modelo saved in the app is submitted to the
 * WhatsApp Business Account, and its answer is read back whenever the list is
 * loaded. Server-only.
 */
import { MetaGraphError, type MetaCloudAPI } from "@/lib/meta-cloud-api";
import { META_TEMPLATE_LANGUAGE, metaTemplateName } from "@/lib/meta-message-sender";
import type { TemplateDraft } from "@/lib/template-rules";

export type ApprovalStatus = "PENDING" | "APPROVED" | "REJECTED";

export interface TemplateApprovals {
  /** Null when submitted, or why it was refused, in words for the Operator. */
  submit(draft: Pick<TemplateDraft, "name" | "body" | "variables">): Promise<string | null>;
  /** The status of each name asked about that the provider knows. */
  statuses(names: string[]): Promise<Map<string, ApprovalStatus>>;
}

/** Anything Meta stopped sending (paused, disabled) can't be used, like a rejection. */
function approvalStatus(status: string): ApprovalStatus {
  if (status === "APPROVED") return "APPROVED";
  return status === "PENDING" || status === "IN_APPEAL" ? "PENDING" : "REJECTED";
}

export function createMetaTemplateApprovals(getAPI: () => MetaCloudAPI): TemplateApprovals {
  return {
    async submit({ name, body, variables }) {
      try {
        await getAPI().createTemplate({ name: metaTemplateName(name), language: META_TEMPLATE_LANGUAGE, body, examples: variables });
        return null;
      } catch (error) {
        if (error instanceof MetaGraphError && error.httpStatus < 500) return `A Meta não aceitou este modelo: ${error.details ?? error.message}`;
        throw error;
      }
    },
    async statuses(names) {
      const known = new Map((await getAPI().listTemplates(META_TEMPLATE_LANGUAGE)).map(({ name, status }) => [name, status]));
      return new Map(names.flatMap((name) => {
        const status = known.get(metaTemplateName(name));
        return status ? [[name, approvalStatus(status)] as const] : [];
      }));
    },
  };
}
