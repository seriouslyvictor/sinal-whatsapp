import type { Pacing } from "@/lib/pacing";
import type { OptOutPreview } from "@/lib/opt-out";

/**
 * Contract between the Envio wizard (Mensagem → Planilha → Confira) and the
 * send preparation module behind POST /api/campaigns/prepare and POST /api/campaigns.
 * Client-safe: types only.
 */

/** One parsed Planilha row, keyed by column header. Cell values are already strings. */
export type ContactRow = Record<string, string>;

/** Variable (Campo) name → Planilha column header. */
export type ColumnMapping = Record<string, string>;

/** Variable (Campo) name → the one value it takes for every Recipient (Mesmo valor para todos). */
export type SharedValues = Record<string, string>;

/** A Planilha already read by whoever opens Novo envio, with its phone column and matching. */
export type HandoffPlanilha = {
  /** What the Planilha step shows as its source, e.g. the uploaded file's name. */
  fileName: string;
  headers: string[];
  rows: ContactRow[];
  phoneColumn: string;
  columnMapping: ColumnMapping;
};

/** The Planilha step's state: a read Planilha plus the Campos on Mesmo valor para todos (a value may be blank). */
export type PlanilhaState = HandoffPlanilha & { sharedValues: SharedValues };

/**
 * What a caller (the Assistente) already knows when it opens Novo envio. A
 * starting point, never a lock: the Operator can change every part of it.
 */
export type EnvioHandoff = {
  templateId: string;
  /** Campos on Mesmo valor para todos. A blank value is a Campo still to fill. */
  sharedValues: SharedValues;
  planilha?: HandoffPlanilha;
  /** A Rascunho reopened at Confira; sending replaces it. */
  replacesDraftId?: string;
  /** The Envio's own name, when it already has one (a Rascunho). */
  name?: string;
};

export type SendPreparationInput = {
  templateId: string;
  rows: ContactRow[];
  phoneColumn: string;
  columnMapping: ColumnMapping;
  /** Campos filled with the same value for every Recipient instead of a column. */
  sharedValues?: SharedValues;
};

export type ProblemReason =
  | "INVALID_PHONE"
  | "DUPLICATE"
  | "BLOCKLISTED"
  | "NO_WHATSAPP"
  | "MISSING_VARIABLE_VALUE"
  | "OVER_SENDING_CAP";

export type ReadyRecipient = {
  /** 0-based index of the row in the uploaded Planilha. */
  rowIndex: number;
  /** Validated phone, digits only with country code (5511987654321). */
  phone: string;
  /** Variable name → value used to render this Recipient's text. */
  values: Record<string, string>;
  /** The exact text that will be stored on the Message and sent. */
  renderedText: string;
};

export type ProblemRow = {
  rowIndex: number;
  /** The phone cell as it appeared in the Planilha. */
  rawPhone: string;
  reason: ProblemReason;
  /** Plain Portuguese explanation shown to the Operator. */
  message: string;
  /** For MISSING_VARIABLE_VALUE: the Campos left empty. */
  missingVariables?: string[];
};

export type { OptOutPreview };

export type SendPreparation = {
  /** The first few ready Recipients' rendered texts, for the Confira step. */
  previews: ReadyRecipient[];
  ready: ReadyRecipient[];
  problems: ProblemRow[];
  counts: { total: number; ready: number; problems: number };
  /** The Limite de envio this preparation was checked against. */
  sendingCap: { perCampaign: number; remainingToday: number };
};

/** POST /api/campaigns/prepare → the preparation plus the opt-out the active provider appends, if notices carry one, and its Pacing. */
export type PrepareResponse =
  | { success: true; data: SendPreparation & { optOut: OptOutPreview | null; pacing: Pacing } }
  | { success: false; error: string };

/** POST /api/campaigns body: the same input plus the Envio's name. */
export type CreateEnvioRequest = SendPreparationInput & {
  name: string;
  /** Opened from an Assistente handoff. Only the fact is kept, none of the conversation. */
  preparedByAssistant?: boolean;
  /** Saved from a Rascunho reopened at Confira: that Rascunho is replaced by the new Envio. */
  replacesDraftId?: string;
};

export type CreateEnvioResponse =
  | {
      success: true;
      data: { id: string; name: string; status: "DRAFT"; totalContacts: number };
      preparation: SendPreparation;
    }
  | { success: false; error: string; preparation?: SendPreparation };
