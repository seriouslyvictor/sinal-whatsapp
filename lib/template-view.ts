/**
 * Pure view logic for the Modelos de mensagem screen: kept out of the
 * components so it can be unit-tested. Client-safe.
 */
import { CAMPO_TOKEN, extractCampos, type TemplateVariable } from "@/lib/template-rules";
import type { TemplateApprovalStatus } from "@/types/template";

export type BodySegment = { type: "text" | "campo"; value: string };
export type ApprovalBadge = {
  label: string;
  tone: "success" | "warning" | "danger";
  simulated: boolean;
};

/**
 * A Modelo's name is a WhatsApp identifier (a-z, 0-9, _), so it cannot carry accents. These are the
 * words of common notices that need one, put back when the name is shown to people.
 */
const ACCENTED_WORDS: Record<string, string> = {
  mudanca: "mudança",
  horario: "horário",
  horarios: "horários",
  servico: "serviço",
  sessao: "sessão",
  matricula: "matrícula",
  matriculas: "matrículas",
  atualizacao: "atualização",
  reposicao: "reposição",
  comunicacao: "comunicação",
  informacao: "informação",
  confirmacao: "confirmação",
  inscricao: "inscrição",
  convocacao: "convocação",
  avaliacao: "avaliação",
  reuniao: "reunião",
  calendario: "calendário",
  ferias: "férias",
  inicio: "início",
  proximo: "próximo",
  ultimo: "último",
  voce: "você",
  ingles: "inglês",
  matematica: "matemática",
  informatica: "informática",
  documentacao: "documentação",
  cobranca: "cobrança",
  licenca: "licença",
  emergencia: "emergência",
  sabado: "sábado",
  nao: "não",
  pagina: "página",
  apresentacao: "apresentação",
  orientacao: "orientação",
  orientacoes: "orientações",
};

/** `lembrete_horario` -> "Lembrete aula"; `mudanca_horario` -> "Mudança horário". */
export function templateTitle(name: string): string {
  const words = name
    .split("_")
    .filter(Boolean)
    .map((word) => ACCENTED_WORDS[word] ?? word)
    .join(" ");
  if (!words) return name;
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** Splits a body into plain text and `{{campo}}` segments, in order. */
export function splitBodySegments(body: string): BodySegment[] {
  const segments: BodySegment[] = [];
  let last = 0;
  for (const match of body.matchAll(CAMPO_TOKEN)) {
    const name = match[1].trim();
    if (!name) continue;
    const start = match.index ?? 0;
    if (start > last) segments.push({ type: "text", value: body.slice(last, start) });
    segments.push({ type: "campo", value: name });
    last = start + match[0].length;
  }
  if (last < body.length) segments.push({ type: "text", value: body.slice(last) });
  return segments;
}

/** One row per Campo in the body, keeping examples already typed. */
export function syncVariables(body: string, current: TemplateVariable[]): TemplateVariable[] {
  return extractCampos(body).map((name) => ({
    name,
    example: current.find((v) => v.name === name)?.example ?? "",
  }));
}

/** The message with example values filled in; blank examples stay as {{campo}}. */
export function renderPreview(body: string, variables: TemplateVariable[]): string {
  return splitBodySegments(body)
    .map((s) => {
      if (s.type === "text") return s.value;
      const example = variables.find((v) => v.name === s.value)?.example.trim();
      return example || `{{${s.value}}}`;
    })
    .join("");
}

export function approvalBadge(status: TemplateApprovalStatus, simulated: boolean): ApprovalBadge {
  switch (status) {
    case "APPROVED":
      return simulated
        ? { label: "Aprovado (teste)", tone: "success", simulated: true }
        : { label: "Aprovado", tone: "success", simulated: false };
    case "PENDING":
      return { label: "Em análise", tone: "warning", simulated: false };
    case "REJECTED":
      return { label: "Recusado", tone: "danger", simulated: false };
  }
}

/** The warning beside the hold-to-confirm Excluir. */
export function excludeConsequence(templateName: string): string {
  return `O modelo ${templateTitle(templateName)} sai da lista e não poderá ser usado em novos envios. Os envios já feitos com ele continuam no histórico.`;
}

/** The toast after Excluir: an unused Modelo is gone; a used one stays behind its Envios. */
export function excludedMessage(outcome: "deleted" | "archived"): string {
  return outcome === "deleted"
    ? "Modelo excluído."
    : "Modelo excluído. Os envios que já o usaram continuam no histórico.";
}
