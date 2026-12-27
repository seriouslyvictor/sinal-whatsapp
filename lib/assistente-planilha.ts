/**
 * The Planilha the Operator gives the Assistente: read by the existing
 * parser in the browser, matched by the existing matcher first, and handed to
 * the model only as headers and a few masked sample rows when a gap is left.
 * The rows stay in the browser. Pure and client-safe; reuses it for
 * Recipients read from pasted text.
 */
import type { ColumnMatching } from "@/lib/assistant-planilha-tools";
import { matchColumnsToCampos } from "@/lib/column-matching";
import { unmatchedCampos } from "@/lib/envio-wizard-view";
import { detectPhoneColumn } from "@/lib/phone-column-detector";
import { phoneIssue } from "@/lib/phone-issue";
import type { ContactRow, EnvioHandoff, HandoffPlanilha, SharedValues } from "@/types/envio";

/** A Planilha as read, with the phone column and the matching the existing code found. */
export function readPlanilha(fileName: string, headers: string[], rows: ContactRow[], campos: string[]): HandoffPlanilha {
  return {
    fileName,
    headers,
    rows,
    phoneColumn: detectPhoneColumn(rows, headers).columnName ?? "",
    columnMapping: matchColumnsToCampos(campos, headers),
  };
}

/** How many sample rows the model sees: enough to tell what a column holds. */
export const SAMPLE_ROW_COUNT = 3;

/**
 * What reaches the model of a Planilha, sent beside the conversation and
 * never inside it: the headers, the current matching, the Campos still to
 * match, and a few sample rows with their phone digits masked.
 */
export type PlanilhaForModel = {
  /** The Modelo whose Campos are being matched. The server reads its Campos itself. */
  templateId: string;
  headers: string[];
  /** One array per sample row, in the order of headers. */
  sampleRows: string[][];
  phoneColumn: string;
  columnMapping: Record<string, string>;
  /** The Campos the existing matcher left without a column. */
  missing: string[];
};

/** A digit run with its separators (an X is a digit already masked). */
const NUMBER_RUN = /\+?\(?[\dX][\dX\s().-]*[\dX]/g;
const KEPT_DIGITS = 3;

function maskDigits(text: string): string {
  let kept = 0;
  return text.replace(/\d/g, (digit) => (kept++ < KEPT_DIGITS ? digit : "X"));
}

/**
 * Masks what could be a phone: every digit after the first three of a number
 * with 8 digits or more, and of every cell in the phone column. The model
 * only needs to see that the column holds phones. Idempotent, so the server
 * masks again whatever the browser sent.
 */
export function maskSampleCell(cell: string, inPhoneColumn: boolean): string {
  if (inPhoneColumn) {
    let kept = 0;
    return cell.replace(/[\dX]/g, (char) => (kept++ < KEPT_DIGITS && char !== "X" ? char : "X"));
  }
  return cell.replace(NUMBER_RUN, (run) => (run.replace(/[^\dX]/g, "").length >= 8 ? maskDigits(run) : run));
}

export function planilhaForModel(planilha: HandoffPlanilha, templateId: string, gaps: MatchingGaps): PlanilhaForModel {
  return {
    templateId,
    headers: planilha.headers,
    sampleRows: planilha.rows
      .slice(0, SAMPLE_ROW_COUNT)
      .map((row) => planilha.headers.map((header) => maskSampleCell(row[header] ?? "", header === planilha.phoneColumn))),
    phoneColumn: planilha.phoneColumn,
    columnMapping: planilha.columnMapping,
    missing: gaps.campos,
  };
}

/**
 * What one request carries of the Planilha. The turn that attaches it sends
 * the headers and masked sample rows, and only when the existing matcher left
 * a gap (otherwise there is no model call at all). Every later turn sends the
 * headers and the matching so far, never a row, so the Operator can still
 * correct a column in the chat.
 */
export function planilhaForTurn(
  planilha: HandoffPlanilha,
  templateId: string,
  campos: string[],
  sharedValues: SharedValues,
  turn: "attach" | "later",
): PlanilhaForModel | null {
  const gaps = matchingGaps(planilha, campos, sharedValues);
  if (turn === "attach") return gaps.campos.length > 0 || gaps.phone ? planilhaForModel(planilha, templateId, gaps) : null;
  return { ...planilhaForModel(planilha, templateId, gaps), sampleRows: [] };
}

/** What the existing code left unmatched. With no gap, the model is not asked at all. */
export type MatchingGaps = { campos: string[]; phone: boolean };

export function matchingGaps(planilha: HandoffPlanilha, campos: string[], sharedValues: SharedValues): MatchingGaps {
  // A Campo on Mesmo valor para todos is filled, whether or not its value is still blank: the card asks for it.
  const fromPlanilha = campos.filter((campo) => sharedValues[campo] === undefined);
  return {
    campos: unmatchedCampos(fromPlanilha, planilha.columnMapping, planilha.headers),
    phone: !planilha.phoneColumn || !planilha.headers.includes(planilha.phoneColumn),
  };
}

/**
 * What the table tells the Operator before Confira: the Campos still without
 * a column, a missing phone column, and how many phones Confira will refuse.
 * Ready means Confira can open; it still runs every check itself.
 */
export function planilhaStatus(planilha: HandoffPlanilha, campos: string[], sharedValues: SharedValues) {
  const gaps = matchingGaps(planilha, campos, sharedValues);
  const invalidPhones = gaps.phone
    ? 0
    : planilha.rows.filter((row) => phoneIssue(row[planilha.phoneColumn] ?? "") !== null).length;
  return {
    unmatched: gaps.campos,
    phoneMissing: gaps.phone,
    invalidPhones,
    ready: planilha.rows.length > 0 && !gaps.phone && gaps.campos.length === 0,
  };
}

/** What the Operator set by hand in the table. The model never overrides it. */
export type PlanilhaEdits = { phone: boolean; campos: string[] };

export const NO_EDITS: PlanilhaEdits = { phone: false, campos: [] };

/**
 * The model's matching applied to the table, under the Operator's edits: a
 * Campo or phone column they set by hand stays as they set it. A header the
 * Planilha lacks is ignored (the server refuses it first).
 */
export function applyColumnMatching(
  planilha: HandoffPlanilha,
  combinacao: ColumnMatching,
  edits: PlanilhaEdits,
): HandoffPlanilha {
  const has = (column: string) => planilha.headers.includes(column);
  const columnMapping = { ...planilha.columnMapping };
  for (const [campo, coluna] of Object.entries(combinacao.campos)) {
    if (!edits.campos.includes(campo) && has(coluna)) columnMapping[campo] = coluna;
  }
  const phone = combinacao.colunaTelefone;
  const phoneColumn = !edits.phone && phone && has(phone) ? phone : planilha.phoneColumn;
  return { ...planilha, phoneColumn, columnMapping };
}

/** The Operator's correction of one cell; every other cell stays exactly as read. */
export function editCell(planilha: HandoffPlanilha, rowIndex: number, header: string, value: string): HandoffPlanilha {
  return {
    ...planilha,
    rows: planilha.rows.map((row, index) => (index === rowIndex ? { ...row, [header]: value } : row)),
  };
}

/**
 * What the Operator changed by hand in the chat's table: the phone column, a
 * Campo's column ("" clears it), and cells by row index. Kept apart from the
 * Planilha as read, so the table is always derived the same way.
 */
export type PlanilhaCorrections = {
  phoneColumn?: string;
  columnMapping: Record<string, string>;
  cells: Record<number, ContactRow>;
};

export const NO_CORRECTIONS: PlanilhaCorrections = { columnMapping: {}, cells: {} };

/**
 * The table the chat shows and hands to Confira: the Planilha as read, every
 * model matching applied in order, and the Operator's corrections over all of
 * them, whenever they were made.
 */
export function planilhaAsEdited(
  read: HandoffPlanilha,
  matchings: readonly ColumnMatching[],
  corrections: PlanilhaCorrections,
): HandoffPlanilha {
  const edits: PlanilhaEdits = {
    phone: corrections.phoneColumn !== undefined,
    campos: Object.keys(corrections.columnMapping),
  };
  const matched = matchings.reduce((planilha, matching) => applyColumnMatching(planilha, matching, edits), read);
  const columnMapping = { ...matched.columnMapping };
  for (const [campo, column] of Object.entries(corrections.columnMapping)) {
    if (column) columnMapping[campo] = column;
    else delete columnMapping[campo];
  }
  return {
    ...matched,
    phoneColumn: corrections.phoneColumn ?? matched.phoneColumn,
    columnMapping,
    rows: matched.rows.map((row, index) => (corrections.cells[index] ? { ...row, ...corrections.cells[index] } : row)),
  };
}

type PartLike ={ type: string; state?: string; toolCallId?: string; output?: unknown };

/** The accepted set_column_matching results in a reply, in order, each with its call id so it is applied once. */
export function acceptedMatchings(message: { parts: readonly PartLike[] }): { toolCallId: string; combinacao: ColumnMatching }[] {
  return message.parts.flatMap((part) => {
    if (part.type !== "tool-set_column_matching" || part.state !== "output-available" || !part.toolCallId) return [];
    const output = part.output as { ok?: unknown; combinacao?: ColumnMatching } | undefined;
    return output?.ok === true && output.combinacao ? [{ toolCallId: part.toolCallId, combinacao: output.combinacao }] : [];
  });
}

/** What Novo envio opens with: the Modelo, the card's Shared Values, and the Planilha as the Operator left it. */
export function planilhaHandoff(templateId: string, values: SharedValues, planilha: HandoffPlanilha): EnvioHandoff {
  const sharedValues = Object.fromEntries(
    Object.entries(values)
      .map(([campo, value]) => [campo, value.trim()] as const)
      .filter(([, value]) => value !== ""),
  );
  return { templateId, sharedValues, planilha };
}
