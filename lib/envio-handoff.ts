/**
 * Where Novo envio opens when a caller (the Assistente) hands it what it
 * already knows: a pure decision, kept beside lib/envio-wizard-view.ts so it
 * can be unit-tested. Client-safe.
 */
import {
  campoNames,
  canAdvanceFromPlanilha,
  isSelectableTemplate,
  sharedValueMessage,
  unmatchedCampos,
} from "@/lib/envio-wizard-view";
import { isRecord, isStringArray, isStringRecord } from "@/lib/json-guards";
import { sharedValuesProblem } from "@/lib/shared-value";
import { templateTitle } from "@/lib/template-view";
import type { EnvioHandoff, PlanilhaState, SharedValues } from "@/types/envio";
import type { TemplateSummary } from "@/types/template";

/** Passo 1 Modelo, 2 Planilha, 3 Confira. */
export type WizardStep = 1 | 2 | 3;

export type HandoffStart = {
  step: WizardStep;
  /** The Modelo to select, or null when the handoff's Modelo can't be used. */
  templateId: string | null;
  /** Shared Values to apply once a Planilha is loaded. */
  sharedValues: SharedValues;
  /** The Planilha to load, already carrying the Shared Values. */
  planilha: PlanilhaState | null;
  /** Why the handoff landed earlier than it asked, in pt-BR, or null. */
  notice: string | null;
};

function atModelo(notice: string): HandoffStart {
  return { step: 1, templateId: null, sharedValues: {}, planilha: null, notice };
}

export function handoffStart(handoff: EnvioHandoff, templates: TemplateSummary[]): HandoffStart {
  // The Assistente builds handoffs from model output: never trust the shape.
  if (!isWellFormed(handoff)) {
    return atModelo("Não foi possível usar o envio sugerido. Escolha o Modelo de mensagem para continuar.");
  }
  const template = templates.find((t) => t.id === handoff.templateId);
  // The list holds only active Modelos, so a missing one was archived.
  if (!template) return atModelo("O Modelo de mensagem sugerido foi arquivado. Escolha outro Modelo para continuar.");
  if (!isSelectableTemplate(template)) {
    return atModelo(
      `O Modelo de mensagem sugerido (${templateTitle(template.name)}) ainda não foi aprovado. Escolha outro Modelo para continuar.`,
    );
  }

  const campos = campoNames(template);
  const sharedValues: SharedValues = {};
  const unknown: string[] = [];
  for (const [campo, value] of Object.entries(handoff.sharedValues)) {
    if (campos.includes(campo)) sharedValues[campo] = value;
    else unknown.push(campo);
  }
  const planilha = handoff.planilha ? { ...handoff.planilha, sharedValues } : null;
  const notice =
    unknownCamposNotice(unknown) ?? brokenSharedValueNotice(sharedValues) ?? (planilha && planilhaNotice(campos, planilha));
  return {
    // Confira only when nothing needed a word: the Planilha checks are in planilhaNotice.
    step: planilha && notice === null ? 3 : 2,
    templateId: template.id,
    sharedValues,
    planilha,
    notice,
  };
}

function isWellFormed(handoff: unknown): handoff is EnvioHandoff {
  if (!isRecord(handoff) || typeof handoff.templateId !== "string") return false;
  if (!isStringRecord(handoff.sharedValues)) return false;
  const planilha = handoff.planilha;
  if (planilha === undefined) return true;
  return (
    isRecord(planilha) &&
    typeof planilha.fileName === "string" &&
    isStringArray(planilha.headers) &&
    Array.isArray(planilha.rows) &&
    planilha.rows.every(isRecord) &&
    typeof planilha.phoneColumn === "string" &&
    isRecord(planilha.columnMapping)
  );
}

function unknownCamposNotice(unknown: string[]): string | null {
  if (unknown.length === 0) return null;
  return unknown.length === 1
    ? `O Modelo de mensagem não tem o Campo ${unknown[0]}, então o valor sugerido para ele foi retirado. Confira os Campos.`
    : `O Modelo de mensagem não tem os Campos ${listCampos(unknown)}, então os valores sugeridos para eles foram retirados. Confira os Campos.`;
}

/**
 * The first Shared Value that breaks the rules. A blank one is a Campo still
 * to fill, not a mistake: the Planilha step already asks for it.
 */
function brokenSharedValueNotice(sharedValues: SharedValues): string | null {
  const filled = Object.fromEntries(Object.entries(sharedValues).filter(([, value]) => value.trim() !== ""));
  const problem = sharedValuesProblem(filled);
  return problem ? `${problem}.` : null;
}

/** What keeps a handed-off Planilha from going to Confira, or null when nothing does. */
function planilhaNotice(campos: string[], planilha: PlanilhaState): string | null {
  if (planilha.rows.length === 0) return "A Planilha sugerida não tem Destinatários. Traga outra Planilha.";
  if (!planilha.phoneColumn || !planilha.headers.includes(planilha.phoneColumn)) {
    return "Não encontramos a coluna do telefone na Planilha sugerida. Escolha qual é.";
  }
  const unmatched = unmatchedCampos(campos, planilha.columnMapping, planilha.headers, planilha.sharedValues);
  const blank = unmatched.find((campo) => planilha.sharedValues[campo] !== undefined);
  if (blank !== undefined) return `${sharedValueMessage(blank, planilha.sharedValues[blank])}.`;
  if (unmatched.length === 1) {
    return `O Campo ${unmatched[0]} não tem coluna da Planilha nem Mesmo valor para todos. Escolha como preenchê-lo.`;
  }
  if (unmatched.length > 1) {
    return `Os Campos ${listCampos(unmatched)} não têm coluna da Planilha nem Mesmo valor para todos. Escolha como preenchê-los.`;
  }
  // Same rule as the Planilha step's Continuar, so the two never disagree.
  return canAdvanceFromPlanilha({
    rowCount: planilha.rows.length,
    headers: planilha.headers,
    phoneColumn: planilha.phoneColumn,
    unmatched,
  })
    ? null
    : "Confira a Planilha sugerida antes de continuar.";
}

/** "data", "data e horario", "nome, data e horario". */
function listCampos(campos: string[]): string {
  return campos.length === 1 ? campos[0] : `${campos.slice(0, -1).join(", ")} e ${campos[campos.length - 1]}`;
}
