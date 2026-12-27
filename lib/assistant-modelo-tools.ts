/**
 * The Assistente's Modelo tools (docs/architecture.md): plain handlers the tool loop
 * calls, with the database passed in so they are tested on a real Postgres
 * without a model. Read-only: none of them writes or reaches the MessageSender.
 * Server-side only.
 */
import type { PrismaClient } from "@prisma/client";

import { sharedValueProblem } from "@/lib/shared-value";
import { extractCampos, validateTemplateDraft, type TemplateVariable } from "@/lib/template-rules";
import type { EnvioHandoff, SharedValues } from "@/types/envio";
import { isTemplateTopic, TEMPLATE_TOPICS, topicLabel, type TemplateTopic } from "@/lib/template-topics";

/** One line of the Modelo index the instruction carries: no body, so it stays small. */
export type ModeloIndexEntry = {
  id: string;
  nome: string;
  assunto: string;
  campos: string[];
};

export type ModeloToolsDependencies = {
  database: Pick<PrismaClient, "template">;
};

/** The Modelos an offer may name: active and approved. */
const OFFERABLE = { archivedAt: null, approvalStatus: "APPROVED" } as const;

function campos(variables: unknown): TemplateVariable[] {
  return Array.isArray(variables) ? (variables as TemplateVariable[]) : [];
}

export function createModeloTools({ database }: ModeloToolsDependencies) {
  async function index(): Promise<ModeloIndexEntry[]> {
    const rows = await database.template.findMany({
      where: OFFERABLE,
      orderBy: { name: "asc" },
      select: { id: true, name: true, topic: true, variables: true },
    });
    return rows.map((row) => ({
      id: row.id,
      nome: row.name,
      assunto: topicLabel(row.topic as TemplateTopic),
      campos: campos(row.variables).map((variable) => variable.name),
    }));
  }

  async function findOfferable(id: string) {
    return database.template.findFirst({
      where: { ...OFFERABLE, id },
      select: { id: true, name: true, body: true, variables: true },
    });
  }

  /** The only way a Modelo's body reaches the model. */
  async function getTemplate(id: string): Promise<GetTemplateResult> {
    const row = await findOfferable(id);
    if (!row) return { ok: false, problema: NOT_OFFERABLE };
    return {
      ok: true,
      modelo: {
        id: row.id,
        nome: row.name,
        texto: row.body,
        campos: campos(row.variables).map((variable) => ({ nome: variable.name, exemplo: variable.example })),
      },
    };
  }

  /**
   * The model's answer. Checked with the same Shared Value rule as Novo envio,
   * so an offer the wizard would refuse never reaches the Operator.
   */
  async function offerTemplate(input: OfferTemplateInput): Promise<OfferTemplateResult> {
    const row = await findOfferable(input.templateId);
    if (!row) return { ok: false, problema: NOT_OFFERABLE };
    const names = campos(row.variables).map((variable) => variable.name);

    const sharedValues: SharedValues = {};
    for (const { campo, valor } of input.sharedValues) {
      if (!names.includes(campo)) {
        return { ok: false, problema: `Esse Modelo não tem o Campo ${campo}. Os Campos dele são: ${names.join(", ")}.` };
      }
      if (campo in sharedValues) return { ok: false, problema: `Campo ${campo}: mande um valor só por Campo.` };
      if (!valor.trim()) {
        return {
          ok: false,
          problema: `Campo ${campo}: deixe de fora um Campo que o pedido não diz, em vez de mandá-lo vazio.`,
        };
      }
      const problem = sharedValueProblem(valor);
      if (problem) return { ok: false, problema: `Campo ${campo}: ${problem}.` };
      sharedValues[campo] = valor;
    }
    return { ok: true, oferta: { templateId: row.id, nome: row.name, sharedValues } };
  }

  /**
   * A new Modelo for the Operator to accept. Read-only: it is saved only
   * when the Operator accepts the card, through the Modelos screen's path.
   */
  async function proposeTemplate(input: ProposeTemplateInput): Promise<ProposeTemplateResult> {
    if (!isTemplateTopic(input.assunto)) {
      const ids = TEMPLATE_TOPICS.map((topic) => topic.id).join(", ");
      return { ok: false, problema: `Assunto ${input.assunto} não existe. Use um destes: ${ids}.` };
    }
    // The same rules the Modelos screen saves with, so the card never shows a Modelo it would refuse.
    const violations = validateTemplateDraft({
      name: input.nome,
      body: input.texto,
      variables: input.campos.map(({ campo, exemplo }) => ({ name: campo, example: exemplo })),
      topic: input.assunto,
    });
    if (violations.length > 0) return { ok: false, problema: violations.map((v) => v.message).join("\n") };

    const taken = await database.template.findFirst({ where: { activeName: input.nome }, select: { id: true } });
    if (taken) {
      return {
        ok: false,
        problema: `Já existe um Modelo chamado ${input.nome}. Se ele serve, ofereça esse; senão, escolha outro nome.`,
      };
    }

    const order = extractCampos(input.texto);
    const sorted = [...input.campos].sort((a, b) => order.indexOf(a.campo) - order.indexOf(b.campo));
    const sharedValues: SharedValues = {};
    for (const { campo, valor } of sorted) {
      // An empty valor is a Campo the request does not state: it comes from the Planilha.
      if (!valor?.trim()) continue;
      const problem = sharedValueProblem(valor);
      if (problem) return { ok: false, problema: `Campo ${campo}: ${problem}.` };
      sharedValues[campo] = valor;
    }
    return {
      ok: true,
      proposta: {
        nome: input.nome,
        assunto: input.assunto,
        texto: input.texto,
        campos: sorted.map(({ campo, exemplo }) => ({ nome: campo, exemplo })),
        sharedValues,
      },
    };
  }

  return { index, getTemplate, offerTemplate, proposeTemplate };
}

/** Flat like OfferTemplateInput. `valor` is the Shared Value, left empty when the request does not say it. */
export type ProposeTemplateInput = {
  nome: string;
  assunto: string;
  texto: string;
  campos: { campo: string; exemplo: string; valor?: string }[];
};

/** A proposal that passed the Template rules: what the approval card starts from. */
export type ModeloProposal = {
  nome: string;
  assunto: TemplateTopic;
  texto: string;
  campos: { nome: string; exemplo: string }[];
  sharedValues: SharedValues;
};

export type ProposeTemplateResult = { ok: true; proposta: ModeloProposal } | ToolRefusal;

/** Flat on purpose: Gemini refuses tool schemas that are too complex. */
export type OfferTemplateInput = {
  templateId: string;
  sharedValues: { campo: string; valor: string }[];
};

/** An accepted offer is what Novo envio's handoff takes, plus the name for the card. */
export type OfferTemplateResult =
  | { ok: true; oferta: Pick<EnvioHandoff, "templateId" | "sharedValues"> & { nome: string } }
  | ToolRefusal;

const NOT_OFFERABLE = "Esse Modelo não está na lista de Modelos disponíveis. Use um id da lista.";

/** A tool's refusal goes back to the model as its result, so it can correct itself. */
export type ToolRefusal = { ok: false; problema: string };

export type GetTemplateResult =
  | { ok: true; modelo: { id: string; nome: string; texto: string; campos: { nome: string; exemplo: string }[] } }
  | ToolRefusal;

export type ModeloTools = ReturnType<typeof createModeloTools>;
