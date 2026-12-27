/**
 * One Assistente turn: the tool loop behind /api/assistant. Every
 * structured result is a tool call's arguments, checked by the server and,
 * when refused, handed back to the model as the tool result. No tool sends a
 * message, starts an Envio or writes to Postgres. Server-side only.
 */
import { isStepCount, streamText, tool, type LanguageModel, type ModelMessage, type StopCondition, type ToolSet } from "ai";
import { z } from "zod";

import { ASSISTANT_LIMITS } from "@/lib/assistant-limits";
import type { ModeloTools } from "@/lib/assistant-modelo-tools";
import { checkReadRecipients, type ColadaForTool } from "@/lib/assistant-colada-tools";
import { checkColumnMatching } from "@/lib/assistant-planilha-tools";
import type { ColadaForModel } from "@/lib/assistente-colada";
import type { PlanilhaForModel } from "@/lib/assistente-planilha";
import { assistantInstructions, coladaDataBlock } from "@/lib/assistant-prompt";
import { TEMPLATE_TOPICS } from "@/lib/template-topics";

const TOPIC_IDS = TEMPLATE_TOPICS.map((topic) => topic.id) as [string, ...string[]];


/** Log lines carry counts and outcomes, never content (docs/architecture.md). */
export type AssistantLogger = {
  info(line: Record<string, unknown>): void;
  error(line: Record<string, unknown>): void;
};

export type AssistantTurnInput = {
  model: LanguageModel;
  messages: ModelMessage[];
  modelos: ModeloTools;
  /** The Planilha the Operator gave, as the model may see it: headers and masked sample rows. */
  planilha?: PlanilhaForModel;
  /** The pasted lines the existing parser could not read, and the Campos to fill per person. */
  colada?: ColadaForModel;
  logger: AssistantLogger;
  now: Date;
};

/** A pasted list as the tool reads it, with the lines this turn has read so far when it reads a fresh paste. */
type ColadaInTurn = ColadaForTool & { lidas: Set<number> | null };

/** The AI SDK tool set over the Modelo handlers. Outcomes are logged per step, below. */
function assistantToolSet(
  modelos: ModeloTools,
  logger: AssistantLogger,
  planilha?: { headers: string[]; campos: string[] },
  colada?: ColadaInTurn,
) {
  return {
    get_template: tool({
      description:
        "Lê o texto de um Modelo de mensagem e os exemplos dos Campos dele. Use só quando precisar do texto para decidir se o Modelo serve.",
      inputSchema: z.object({ templateId: z.string().describe("O id do Modelo, como aparece na lista.") }),
      execute: ({ templateId }) => modelos.getTemplate(templateId),
    }),
    offer_template: tool({
      description:
        "Oferece ao Operador um Modelo de mensagem com os valores que valem para todos os Destinatários. Inclua em sharedValues só os Campos cujo valor o pedido diz; deixe os outros de fora.",
      inputSchema: z.object({
        templateId: z.string().describe("O id do Modelo, como aparece na lista."),
        sharedValues: z
          .array(
            z.object({
              campo: z.string().describe("O nome do Campo, como aparece na lista."),
              valor: z.string().describe("O valor, em uma linha, como no aviso: 15/11, 19h, Auditório."),
            }),
          )
          .describe("Um item por Campo que o pedido diz. Pode ficar vazio."),
      }),
      execute: (input) => modelos.offerTemplate(input),
    }),
    propose_template: tool({
      description:
        "Propõe ao Operador um Modelo de mensagem novo, só quando nenhum Modelo da lista serve ou quando o Operador pede um novo. Nada é salvo: o Operador confere, pode editar e decide.",
      inputSchema: z.object({
        nome: z.string().describe("Nome do Modelo: letras minúsculas, números e sublinhado, sem acento. Ex.: reuniao_de_pais."),
        assunto: z.enum(TOPIC_IDS).describe("O Assunto do Modelo."),
        texto: z
          .string()
          .describe(
            "O texto do aviso, reutilizável. Cada parte que muda é um Campo escrito {{campo}}. Datas, horários e locais deste aviso viram Campos, nunca texto fixo. Não comece nem termine com um Campo.",
          ),
        campos: z
          .array(
            z.object({
              campo: z.string().describe("O nome do Campo, como no texto: letras minúsculas, números e sublinhado."),
              exemplo: z.string().describe("Um valor de exemplo real, como apareceria na mensagem."),
              valor: z
                .string()
                .describe("O Mesmo valor para todos, quando o pedido diz (15/11, 19h, Auditório). Vazio quando não diz ou quando muda por pessoa."),
            }),
          )
          .describe("Um item por Campo do texto, na ordem em que aparecem."),
      }),
      execute: (input) => modelos.proposeTemplate(input),
    }),
    // Only with a Planilha: without one there are no headers to name.
    ...(planilha && {
      set_column_matching: tool({
        description:
          "Diz qual coluna da Planilha preenche cada Campo que ainda está sem coluna, e qual coluna tem o telefone. Use os nomes das colunas exatamente como aparecem.",
        inputSchema: z.object({
          colunaTelefone: z.string().describe("A coluna com o telefone, quando ainda não foi achada ou o Operador corrige. Vazio para manter a atual."),
          campos: z
            .array(
              z.object({
                campo: z.string().describe("O nome do Campo do Modelo."),
                coluna: z.string().describe("O nome exato da coluna da Planilha."),
              }),
            )
            .describe("Um item por Campo que você combina. Deixe de fora um Campo que nenhuma coluna preenche."),
        }),
        execute: async (input) => checkColumnMatching(input, planilha),
      }),
    }),
    // Only with a pasted list: without one there are no lines to read.
    ...(colada && {
      read_recipients: tool({
        description:
          "Lê os Destinatários das linhas coladas que o sistema não conseguiu ler: um item por pessoa, com as linhas de onde veio, o nome, o telefone copiado do texto e os Campos que a linha diz.",
        inputSchema: z.object({
          destinatarios: z
            .array(
              z.object({
                linhas: z.array(z.number().int()).describe("Os números das linhas de onde a pessoa veio."),
                nome: z.string().describe("O nome da pessoa como está escrito, sem recados nem observações."),
                telefone: z.string().describe("O telefone da pessoa copiado exatamente como está no texto."),
                campos: z
                  .array(
                    z.object({
                      campo: z.string().describe("O nome do Campo, como na lista."),
                      valor: z.string().describe("O valor, como está na linha."),
                    }),
                  )
                  .describe("Só os Campos que a linha diz. Pode ficar vazio."),
              }),
            )
            .describe("Um item por pessoa com telefone claro."),
          naoLidas: z
            .array(z.number().int())
            .describe("As linhas que não são de uma pessoa ou não têm um telefone claro de alguém."),
        }),
        execute: async (input) => {
          const result = checkReadRecipients(input, colada, colada.lidas);
          if (result.ok) {
            const { destinatarios, naoLidas, telefonesFora } = result.leitura;
            logger.info({
              event: "assistant.colada",
              linhas: colada.linhas.length,
              destinatarios: destinatarios.length,
              naoLidas: naoLidas.length,
              telefonesFora,
            });
          }
          return result;
        },
      }),
    }),
  } satisfies ToolSet;
}

type AssistantTools = ReturnType<typeof assistantToolSet>;

/** The tools whose accepted result is the turn's answer, shown to the Operator as a card. */
const ANSWERS = new Set(["offer_template", "propose_template", "set_column_matching", "read_recipients"]);

/**
 * An accepted offer or proposal is the turn's answer: stop there instead of
 * asking the model again. A reading answers once no pasted line is left to read.
 */
const answered: StopCondition<AssistantTools> = ({ steps }) =>
  steps.at(-1)?.toolResults.some((result) => {
    const output = result.output as { ok?: unknown; faltam?: unknown[] } | undefined;
    return ANSWERS.has(result.toolName) && output?.ok === true && (output.faltam?.length ?? 0) === 0;
  }) ?? false;

/** Whether a tool call passed: a handler's own check, or false when the SDK refused it before running it. */
function toolOutcomes(content: readonly { type: string; toolName?: string; output?: unknown }[]) {
  return content.flatMap((part) => {
    if (part.type === "tool-error") return [{ tool: part.toolName, ok: false }];
    if (part.type === "tool-result") return [{ tool: part.toolName, ok: (part.output as { ok?: unknown })?.ok === true }];
    return [];
  });
}

/**
 * The Campos come from the Modelo on the server, never from the browser: null
 * when the server cannot offer it. Each Modelo is fetched once per turn, as a
 * Planilha and a pasted list usually name the same one.
 */
function modeloCamposLookup(modelos: ModeloTools): (templateId: string) => Promise<string[] | null> {
  const fetched = new Map<string, Promise<string[] | null>>();
  return (templateId) => {
    let campos = fetched.get(templateId);
    if (!campos) {
      campos = modelos.getTemplate(templateId).then((modelo) => (modelo.ok ? modelo.modelo.campos.map((campo) => campo.nome) : null));
      fetched.set(templateId, campos);
    }
    return campos;
  };
}

/**
 * The pasted lines travel as a marked data block in the Operator's latest
 * message, never in the instructions, so no line can become a rule.
 */
function withColadaData(messages: ModelMessage[], colada: ColadaForModel): ModelMessage[] {
  const at = messages.findLastIndex((message) => message.role === "user");
  if (at === -1) return messages;
  const last = messages[at] as Extract<ModelMessage, { role: "user" }>;
  const parts = typeof last.content === "string" ? [{ type: "text" as const, text: last.content }] : last.content;
  const withData = { ...last, content: [...parts, { type: "text" as const, text: coladaDataBlock(colada) }] };
  return [...messages.slice(0, at), withData, ...messages.slice(at + 1)];
}

export async function runAssistantTurn({ model, messages, modelos, planilha, colada, logger, now }: AssistantTurnInput) {
  const index = await modelos.index();
  const modeloCampos = modeloCamposLookup(modelos);
  const campos = planilha ? ((await modeloCampos(planilha.templateId)) ?? []) : [];
  const matching = planilha && { headers: planilha.headers, campos };
  // The prompt names only the Modelo's own Campos, whatever the browser sent.
  const ofModelo = planilha && {
    ...planilha,
    columnMapping: Object.fromEntries(Object.entries(planilha.columnMapping).filter(([campo]) => campos.includes(campo))),
    missing: planilha.missing.filter((campo) => campos.includes(campo)),
  };
  // The server looks the Modelo up itself: an id it cannot offer drops the list, and
  // the Campos to fill per person are the Modelo's own, whatever the browser sent.
  // The browser's id is a lookup key only; it never reaches the model.
  const coladaCampos = colada ? await modeloCampos(colada.templateId) : null;
  const ofColada = colada && coladaCampos ? { ...colada, campos: colada.campos.filter((campo) => coladaCampos.includes(campo)) } : undefined;
  const reading = ofColada && {
    linhas: ofColada.linhas,
    numeros: ofColada.numeros,
    campos: ofColada.campos,
    lidas: ofColada.turno === "attach" ? new Set<number>() : null,
  };
  return streamText({
    model,
    instructions: assistantInstructions({ index, now, planilha: ofModelo, colada: Boolean(ofColada) }),
    messages: ofColada ? withColadaData(messages, ofColada) : messages,
    tools: assistantToolSet(modelos, logger, matching, reading),
    stopWhen: [isStepCount(ASSISTANT_LIMITS.maxSteps), answered],
    // Per step, so a turn that fails halfway still logs what it was billed for.
    onStepFinish: ({ stepNumber, content, usage }) => {
      for (const outcome of toolOutcomes(content)) logger.info({ event: "assistant.tool", ...outcome });
      logger.info({
        event: "assistant.step",
        step: stepNumber + 1,
        inputTokens: usage.inputTokens ?? 0,
        outputTokens: usage.outputTokens ?? 0,
        cachedTokens: usage.inputTokenDetails.cacheReadTokens ?? 0,
      });
    },
    // The SDK's default prints the error, and a provider error carries the whole request.
    onError: ({ error }) => {
      logger.error({ event: "assistant.error", kind: error instanceof Error ? error.name : typeof error });
    },
  });
}
