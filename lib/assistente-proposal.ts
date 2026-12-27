/**
 * The Assistente's proposed Modelo on its approval card: what the card
 * starts from, the Template it would save as the Operator left it, and what
 * accepting does. Saving goes through the Modelos screen's own path (POST
 * /api/templates, createTemplates), and only the Operator's accept calls it.
 * Pure and client-safe; the save is passed in.
 */
import type { ModeloProposal } from "@/lib/assistant-modelo-tools";
import { isSelectableTemplate } from "@/lib/envio-wizard-view";
import { sharedValueProblem } from "@/lib/shared-value";
import {
  NAME_TAKEN,
  validateTemplateDraft,
  type TemplateDraft,
  type TemplateRuleViolation,
} from "@/lib/template-rules";
import type { TemplateTopic } from "@/lib/template-topics";
import { syncVariables } from "@/lib/template-view";
import type { CreateTemplateResult } from "@/lib/templates";
import type { EnvioHandoff, SharedValues } from "@/types/envio";
import type { TemplateSummary } from "@/types/template";

/** The card's fields. Examples and values are kept by Campo name, so editing the text keeps what was typed. */
export type ProposalState = {
  nome: string;
  assunto: TemplateTopic;
  texto: string;
  exemplos: Record<string, string>;
  /** Mesmo valor para todos; an empty one comes from the Planilha. */
  valores: SharedValues;
};

export function proposalStart(proposta: ModeloProposal): ProposalState {
  return {
    nome: proposta.nome,
    assunto: proposta.assunto,
    texto: proposta.texto,
    exemplos: Object.fromEntries(proposta.campos.map((campo) => [campo.nome, campo.exemplo])),
    valores: { ...proposta.sharedValues },
  };
}

/** The Template the card would save: one Campo per `{{campo}}` in the text, in order. */
export function proposalDraft(state: ProposalState): TemplateDraft {
  const variables = syncVariables(
    state.texto,
    Object.entries(state.exemplos).map(([name, example]) => ({ name, example })),
  );
  return { name: state.nome, body: state.texto, variables, topic: state.assunto };
}

/** The values the Operator left filled, for the Campos still in the text. */
export function proposalSharedValues(state: ProposalState): SharedValues {
  const campos = proposalDraft(state).variables.map((variable) => variable.name);
  return Object.fromEntries(
    campos.flatMap((campo) => {
      const value = state.valores[campo]?.trim();
      return value ? [[campo, value]] : [];
    }),
  );
}

/** A filled value that can't be a Shared Value, as a violation on its Campo. */
export function sharedValueViolations(state: ProposalState): TemplateRuleViolation[] {
  return proposalDraft(state).variables.flatMap(({ name }) => {
    const value = state.valores[name] ?? "";
    const problem = value.trim() ? sharedValueProblem(value) : null;
    return problem ? [{ field: "variables" as const, variable: name, code: "shared_value", message: `${problem}.` }] : [];
  });
}

/**
 * What the card shows while the Operator edits: the Modelos screen's rules, a
 * name another active Modelo has, and the Shared Value rule. Accept stays off
 * while there is any.
 */
export function proposalProblems(state: ProposalState, activeNames: readonly string[]): TemplateRuleViolation[] {
  const rules = validateTemplateDraft(proposalDraft(state));
  const taken = activeNames.includes(state.nome) ? [NAME_TAKEN] : [];
  return [...rules, ...taken, ...sharedValueViolations(state)];
}

export type AcceptOutcome =
  /** Saved and approved: Novo envio opens with it. */
  | { kind: "ready"; template: TemplateSummary; handoff: EnvioHandoff }
  /** Saved, waiting for Template Approval (Meta): Novo envio can use it once Aprovado. */
  | { kind: "pending"; template: TemplateSummary }
  /** Not saved: what to fix on the card. */
  | { kind: "refused"; violations: TemplateRuleViolation[] };

export type SaveTemplate = (draft: TemplateDraft) => Promise<CreateTemplateResult>;

export async function acceptProposal(state: ProposalState, save: SaveTemplate): Promise<AcceptOutcome> {
  const broken = sharedValueViolations(state);
  if (broken.length > 0) return { kind: "refused", violations: broken };

  const result = await save(proposalDraft(state));
  if (!result.ok) return { kind: "refused", violations: result.violations };
  const template = result.template;
  if (!isSelectableTemplate(template)) return { kind: "pending", template };
  return { kind: "ready", template, handoff: { templateId: template.id, sharedValues: proposalSharedValues(state) } };
}
