import type { TemplateVariable } from "@/lib/template-rules";
import type { TemplateTopic } from "@/lib/template-topics";

export type { TemplateVariable };

export type TemplateApprovalStatus = "PENDING" | "APPROVED" | "REJECTED";

/** A Modelo de mensagem as the UI sees it (client-safe). */
export type TemplateSummary = {
  id: string;
  name: string;
  body: string;
  variables: TemplateVariable[];
  category: "UTILITY";
  topic: TemplateTopic;
  approvalStatus: TemplateApprovalStatus;
  approvalSimulated: boolean;
  /** Whether the Template carries an image; fetch it from GET /api/templates/[id]/image. */
  hasImage: boolean;
  createdAt: string;
  /** The last edit; versions the image URL. */
  updatedAt: string;
};
