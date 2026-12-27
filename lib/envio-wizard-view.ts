/**
 * Pure view logic for the Envio wizard (Mensagem, Planilha, Confira): kept out
 * of the components so it can be unit-tested. Client-safe.
 */
import { formatPhoneForDisplay } from "@/lib/phone-validator";
import { sharedValueProblem } from "@/lib/shared-value";
import { templateTitle } from "@/lib/template-view";
import type {
  ColumnMapping,
  ContactRow,
  PlanilhaState,
  ReadyRecipient,
  SendPreparation,
  SendPreparationInput,
  SharedValues,
} from "@/types/envio";
import type { RecipientPreview } from "@/types/envio-tracking";
import type { TemplateSummary } from "@/types/template";

export function isSelectableTemplate(template: TemplateSummary): boolean {
  return template.approvalStatus === "APPROVED";
}

export function campoNames(template: TemplateSummary): string[] {
  return template.variables.map((v) => v.name);
}

/**
 * Campos not yet filled. A Campo on Mesmo valor para todos (a key in
 * sharedValues) needs a usable value; any other needs a column in the Planilha:
 * not absent, empty, or pointing at a column the Planilha lacks.
 */
export function unmatchedCampos(
  campos: string[],
  mapping: ColumnMapping,
  headers: string[],
  sharedValues: SharedValues = {}
): string[] {
  return campos.filter((campo) => {
    const shared = sharedValues[campo];
    if (shared !== undefined) return sharedValueMessage(campo, shared) !== null;
    const column = mapping[campo];
    return !column || !headers.includes(column);
  });
}

export function unmatchedCampoMessage(campo: string): string {
  return `Nenhuma coluna para o Campo ${campo}`;
}

/** Why a Campo's Shared Value can't be used yet, in pt-BR, or null when it can. */
export function sharedValueMessage(campo: string, value: string): string | null {
  if (!value.trim()) return `Escreva o valor do Campo ${campo}`;
  return sharedValueProblem(value);
}

/** Returns new Shared Values; null takes the Campo back to a Planilha column. */
export function setCampoSharedValue(
  sharedValues: SharedValues,
  campo: string,
  value: string | null
): SharedValues {
  const next = { ...sharedValues };
  if (value === null) delete next[campo];
  else next[campo] = value;
  return next;
}

/** Returns a new mapping; an empty column clears the Campo. */
export function setCampoColumn(
  mapping: ColumnMapping,
  campo: string,
  column: string
): ColumnMapping {
  const next = { ...mapping };
  if (column) next[campo] = column;
  else delete next[campo];
  return next;
}

export function canAdvanceFromMensagem(input: {
  template: TemplateSummary | null;
  name: string;
}): boolean {
  return (
    input.template !== null &&
    isSelectableTemplate(input.template) &&
    input.name.trim().length > 0
  );
}

/**
 * Why Passo 1 can't move on yet, in pt-BR, or null when it can: shown beside
 * the disabled Continuar so the button never stays grey without a reason.
 */
export function mensagemBlocker(input: { template: TemplateSummary | null; name: string }): string | null {
  if (!input.template) return "Escolha um Modelo de mensagem para continuar.";
  if (!isSelectableTemplate(input.template)) return "Este Modelo de mensagem ainda não foi aprovado. Escolha outro para continuar.";
  if (!input.name.trim()) return "Escreva o nome do envio para continuar.";
  return null;
}

/** The longest Envio name the API accepts. */
export const ENVIO_NAME_MAX_LENGTH = 100;

/** The name Passo 1 suggests once a Modelo is chosen: "Lembrete aula – 13/11". */
export function defaultEnvioName(templateName: string, now: Date): string {
  const date = now.toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" });
  const suffix = ` – ${date}`;
  return templateTitle(templateName).slice(0, ENVIO_NAME_MAX_LENGTH - suffix.length) + suffix;
}

/** The body Confira posts to /api/campaigns/prepare, from the chosen Modelo and the Planilha step's state. */
export function sendPreparationInput(
  templateId: string,
  planilha: Pick<PlanilhaState, "rows" | "phoneColumn" | "columnMapping" | "sharedValues">,
): SendPreparationInput {
  return {
    templateId,
    rows: planilha.rows,
    phoneColumn: planilha.phoneColumn,
    columnMapping: planilha.columnMapping,
    sharedValues: planilha.sharedValues,
  };
}

export function canAdvanceFromPlanilha(input: {
  rowCount: number;
  headers: string[];
  phoneColumn: string;
  unmatched: string[];
}): boolean {
  return (
    input.rowCount > 0 &&
    input.phoneColumn !== "" &&
    input.headers.includes(input.phoneColumn) &&
    input.unmatched.length === 0
  );
}

/** "32 prontos, 2 com problema" with singular/plural and "nenhum" for zero. */
export function summarizePreparation(counts: { ready: number; problems: number }): string {
  const ready =
    counts.ready === 0
      ? "Nenhum pronto"
      : counts.ready === 1
        ? "1 pronto"
        : `${counts.ready} prontos`;
  const problems = counts.problems === 0 ? "nenhum com problema" : `${counts.problems} com problema`;
  return `${ready}, ${problems}`;
}

/** The line a row sits on in the Planilha as staff see it (row 1 is the header). */
export function spreadsheetLine(rowIndex: number): number {
  return rowIndex + 2;
}

/**
 * Why an Envio can't be saved yet, or null when it can. Campaign intake applies
 * the same rule, so the button and the server never disagree.
 */
export function saveBlocker(
  preparation: Pick<SendPreparation, "problems" | "sendingCap"> & {
    counts: Pick<SendPreparation["counts"], "ready">;
  },
): string | null {
  const { counts, problems, sendingCap } = preparation;
  const overCap = problems.filter((problem) => problem.reason === "OVER_SENDING_CAP").length;
  if (overCap > 0) {
    const limit = Math.min(sendingCap.perCampaign, sendingCap.remainingToday);
    return `A planilha passa do Limite de envio: são ${counts.ready + overCap} destinatários e o limite agora é ${limit}. Divida a planilha em envios menores.`;
  }
  if (counts.ready === 0) return "Nenhum destinatário está pronto para receber a mensagem.";
  return null;
}

/** The Planilha column holding the Destinatário's name, if one says "nome". */
export function nameColumnOf(headers: string[]): string | undefined {
  return headers.find((header) => /nome/i.test(header));
}

/** The Destinatário's name on a Planilha row, or null when there is none. */
export function rowName(rows: ContactRow[], rowIndex: number, nameColumn: string | undefined): string | null {
  if (!nameColumn) return null;
  return rows[rowIndex]?.[nameColumn]?.trim() || null;
}

/**
 * Confira's previews in the pager's shape: the name from the Planilha, so the
 * Operator can find the row in their Excel, and the phone written for people.
 */
export function confiraPreviews(
  previews: ReadyRecipient[],
  rows: ContactRow[],
  nameColumn: string | undefined,
): RecipientPreview[] {
  return previews.map((preview) => ({
    id: String(preview.rowIndex),
    phone: formatPhoneForDisplay(preview.phone),
    name: rowName(rows, preview.rowIndex, nameColumn),
    text: preview.renderedText,
  }));
}

/** "Enviar para 32 Destinatários": the only button in the wizard that sends. */
export function sendLabel(count: number): string {
  return `Enviar para ${count} ${count === 1 ? "Destinatário" : "Destinatários"}`;
}

/** What is left of today's Limite de envio once this Envio goes out (never below zero). */
export function remainingAfterSend(remainingToday: number, count: number): number {
  return Math.max(0, remainingToday - count);
}

/**
 * What closing the wizard would lose, for the discard prompt: only what the
 * Operator actually entered, or null when nothing (the wizard just closes).
 */
export function discardDescription(work: { modelo: boolean; name: boolean; planilha: boolean }): string | null {
  const parts = [
    work.modelo && "o Modelo escolhido",
    work.name && "o nome do envio",
    work.planilha && "a Planilha carregada",
  ].filter((part): part is string => Boolean(part));
  if (parts.length === 0) return null;
  const list = parts.length === 1 ? parts[0] : `${parts.slice(0, -1).join(", ")} e ${parts[parts.length - 1]}`;
  // "a Planilha" is feminine; any list of two or more takes the plural.
  const lost = parts.length > 1 ? "serão perdidos" : work.planilha ? "será perdida" : "será perdido";
  return `${list.charAt(0).toUpperCase()}${list.slice(1)} ${lost}. Nenhuma mensagem foi enviada.`;
}
