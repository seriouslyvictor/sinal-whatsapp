/**
 * The demo's Assistente. No generative model runs: each reply is written here,
 * picked by words in the request, and streamed in the same shape the real route
 * streams (app/api/assistant), so the chat, its cards and the table are the
 * app's own. A new Modelo and a reading of a pasted list pass the same checks.
 */
import { createUIMessageStream, createUIMessageStreamResponse } from "ai";

import { phoneRuns, type ColadaForModel } from "@/lib/assistente-colada";
import type { PlanilhaForModel } from "@/lib/assistente-planilha";
import { checkReadRecipients } from "@/lib/assistant-colada-tools";
import type { ModeloProposal } from "@/lib/assistant-modelo-tools";
import { checkColumnMatching } from "@/lib/assistant-planilha-tools";
import type { DemoTemplate } from "@/lib/demo/state";
import { validatePhone } from "@/lib/phone-validator";
import type { SharedValues } from "@/types/envio";

export type DemoReply =
  | { kind: "text"; text: string }
  | { kind: "tool"; tool: "offer_template" | "propose_template" | "set_column_matching" | "read_recipients"; input: unknown; output: unknown };

const HELP =
  "Nesta demonstração as respostas são prontas, sem um modelo de IA por trás. Peça, por exemplo: avisar que o atendimento de amanhã muda para as 20h, lembrar do horário de sexta, chamar para uma reunião dia 15 às 19h, ou lembrar de um pagamento.";

const plain = (text: string) => text.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();

const WEEKDAYS = ["domingo", "segunda", "terca", "quarta", "quinta", "sexta", "sabado"];

const dayMonth = (date: Date) => `${String(date.getDate()).padStart(2, "0")}/${String(date.getMonth() + 1).padStart(2, "0")}`;

/** The day the request states, as "dd/mm"; undefined when it states none. */
function statedDate(request: string, now: Date): string | undefined {
  const written = request.match(/\b(\d{1,2}\/\d{1,2})\b/)?.[1];
  if (written) return written;
  const inDays = (days: number) => dayMonth(new Date(now.getFullYear(), now.getMonth(), now.getDate() + days));
  if (/\bamanha\b/.test(request)) return inDays(1);
  if (/\bhoje\b/.test(request)) return inDays(0);
  const weekday = WEEKDAYS.findIndex((day) => new RegExp(`\\b${day}\\b`).test(request));
  if (weekday !== -1) return inDays((weekday - now.getDay() + 7) % 7 || 7);
  const day = Number(request.match(/\bdia (\d{1,2})\b/)?.[1]);
  if (!day || day > 31) return undefined;
  // "Dia 15" is the next one still to come.
  return dayMonth(new Date(now.getFullYear(), now.getMonth() + (day < now.getDate() ? 1 : 0), day));
}

function statedTime(request: string): string | undefined {
  const match = request.match(/\b(\d{1,2})\s?(?:h|:|horas?\b)\s?(\d{2})?/);
  return match ? `${match[1]}h${match[2] ?? ""}` : undefined;
}

function stated(values: Record<string, string | undefined>): SharedValues {
  return Object.fromEntries(Object.entries(values).filter((entry): entry is [string, string] => entry[1] !== undefined));
}

type Script = { when: RegExp; reply: (request: string, now: Date) => { offer: string; values: SharedValues } | ModeloProposal };

const SCRIPTS: readonly Script[] = [
  {
    when: /reuni/,
    reply: (request, now) => ({
      nome: "convite_reuniao",
      assunto: "EVENTOS",
      texto: "Olá, {{nome}}! Nossa reunião será no dia {{data}}, às {{horario}}. Contamos com você!",
      campos: [
        { nome: "nome", exemplo: "Maria" },
        { nome: "data", exemplo: "15/10" },
        { nome: "horario", exemplo: "19h" },
      ],
      sharedValues: stated({ data: statedDate(request, now), horario: statedTime(request) }),
    }),
  },
  {
    when: /pagament|mensalidade|boleto|vencimento|cobran/,
    reply: (request, now) => ({
      nome: "lembrete_pagamento",
      assunto: "FINANCEIRO",
      texto: "Olá, {{nome}}! O pagamento de {{valor}} vence em {{vencimento}}. Se você já pagou, desconsidere este aviso.",
      campos: [
        { nome: "nome", exemplo: "Maria" },
        { nome: "valor", exemplo: "R$ 120,00" },
        { nome: "vencimento", exemplo: "10/10" },
      ],
      sharedValues: stated({ vencimento: statedDate(request, now) }),
    }),
  },
  {
    when: /confirm/,
    reply: (request, now) => ({
      nome: "confirmacao_horario",
      assunto: "AGENDA",
      texto: "Olá, {{nome}}! Confirme seu horário de {{servico}} até {{prazo}}. Basta responder esta mensagem.",
      campos: [
        { nome: "nome", exemplo: "Maria" },
        { nome: "servico", exemplo: "Fotografia" },
        { nome: "prazo", exemplo: "30/10" },
      ],
      sharedValues: stated({ prazo: statedDate(request, now) }),
    }),
  },
  { when: /cadastro|dados/, reply: (request, now) => ({ offer: "atualizacao_cadastro", values: stated({ prazo: statedDate(request, now) }) }) },
  {
    when: /mud|troc|atras|adi|remarc|passa para/,
    reply: (request, now) => ({ offer: "mudanca_horario", values: stated({ data: statedDate(request, now), novo_horario: statedTime(request) }) }),
  },
  {
    when: /lembr|horario|agend|aula|oficina|atendimento/,
    reply: (request, now) => ({ offer: "lembrete_horario", values: stated({ data: statedDate(request, now), horario: statedTime(request) }) }),
  },
];

function offer(template: DemoTemplate, values: SharedValues): DemoReply {
  const campos = new Set(template.variables.map((variable) => variable.name));
  const sharedValues = Object.fromEntries(Object.entries(values).filter(([campo]) => campos.has(campo)));
  return {
    kind: "tool",
    tool: "offer_template",
    input: { templateId: template.id, sharedValues: Object.entries(sharedValues).map(([campo, valor]) => ({ campo, valor })) },
    output: { ok: true, oferta: { templateId: template.id, nome: template.name, sharedValues } },
  };
}

function replyToRequest(text: string, templates: readonly DemoTemplate[], now: Date): DemoReply {
  const request = plain(text);
  const script = SCRIPTS.find(({ when }) => when.test(request));
  if (!script) return { kind: "text", text: HELP };
  const answer = script.reply(request, now);
  const name = "offer" in answer ? answer.offer : answer.nome;
  // A proposal the visitor already saved is offered as the Modelo it became.
  const template = templates.find((t) => t.name === name);
  if (template) return offer(template, "offer" in answer ? answer.values : answer.sharedValues);
  if ("offer" in answer) return { kind: "text", text: "O Modelo de mensagem desse aviso foi excluído nesta demonstração. Recomece a demonstração para tê-lo de volta." };
  return {
    kind: "tool",
    tool: "propose_template",
    input: {
      nome: answer.nome,
      assunto: answer.assunto,
      texto: answer.texto,
      campos: answer.campos.map(({ nome, exemplo }) => ({ campo: nome, exemplo, valor: answer.sharedValues[nome] ?? "" })),
    },
    output: { ok: true, proposta: answer },
  };
}

/** Other headers people give the same Campo. */
const HEADER_WORDS: Record<string, RegExp> = {
  nome: /nome|cliente|pessoa|aluno|participante/,
  servico: /servico|curso|oficina|atividade|turma/,
  data: /data|dia/,
  horario: /hora/,
  novo_horario: /novo|hora/,
  prazo: /prazo|limite|ate|vence/,
  valor: /valor|preco|total/,
  vencimento: /venc|prazo|data/,
};

function replyToPlanilha(planilha: PlanilhaForModel, campos: string[]): DemoReply {
  const taken = new Set([...Object.values(planilha.columnMapping), planilha.phoneColumn]);
  const free = planilha.headers.filter((header) => !taken.has(header));
  const matches = planilha.missing.flatMap((campo) => {
    const at = free.findIndex((header) => HEADER_WORDS[campo]?.test(plain(header)));
    return at === -1 ? [] : [{ campo, coluna: free.splice(at, 1)[0] }];
  });
  const phoneColumn = planilha.phoneColumn ? "" : (free.find((header) => /fone|cel|whats|contato|numero/.test(plain(header))) ?? "");
  if (matches.length === 0 && !phoneColumn) {
    return { kind: "text", text: "Não encontrei a coluna que falta. Escolha na tabela a coluna de cada Campo, ou preencha o valor no Modelo." };
  }
  const input = { colunaTelefone: phoneColumn, campos: matches };
  return { kind: "tool", tool: "set_column_matching", input, output: checkColumnMatching(input, { headers: planilha.headers, campos }) };
}

/** Words beside a name in a pasted line that are not part of it. */
const NOTE = /\(.*?\)|\b(?:cel|celular|tel|telefone|fone|whats|whatsapp|zap)\b\.?:?/giu;

function replyToColada(colada: ColadaForModel): DemoReply {
  const numeros = colada.numeros ?? colada.linhas.map((_, index) => index + 1);
  const destinatarios: { linhas: number[]; nome: string; telefone: string; campos: [] }[] = [];
  const naoLidas: number[] = [];
  // One reply reads as many lines as one call of the real tool may.
  colada.linhas.slice(0, 20).forEach((line, index) => {
    let start = 0;
    const found = phoneRuns(line).flatMap((run) => {
      const at = line.indexOf(run, start);
      const nome = line.slice(start, at).replace(NOTE, " ").replace(/^[\s,;:|/–—-]+|[\s,;:|/–—-]+$/gu, "").replace(/\s+/g, " ").slice(0, 100);
      start = at + run.length;
      return validatePhone(run).isValid && nome ? [{ linhas: [numeros[index]], nome, telefone: run, campos: [] as [] }] : [];
    });
    if (found.length > 0) destinatarios.push(...found);
    else naoLidas.push(numeros[index]);
  });
  const input = { destinatarios, naoLidas };
  return { kind: "tool", tool: "read_recipients", input, output: checkReadRecipients(input, colada, null) };
}

type ChatMessage = { role?: unknown; parts?: { type?: unknown; text?: unknown }[] };

function lastRequest(messages: unknown): string {
  const last = Array.isArray(messages) ? (messages as ChatMessage[]).findLast((message) => message.role === "user") : undefined;
  return (last?.parts ?? []).flatMap((part) => (part.type === "text" && typeof part.text === "string" ? [part.text] : [])).join(" ");
}

/** What the scripted Assistente answers to one turn. */
export function demoReply(body: Record<string, unknown> | null, templates: readonly DemoTemplate[], now: Date): DemoReply {
  const colada = body?.colada as ColadaForModel | undefined;
  if (colada?.turno === "attach") return replyToColada(colada);
  const planilha = body?.planilha as PlanilhaForModel | undefined;
  if (planilha && planilha.sampleRows.length > 0) {
    const campos = templates.find((t) => t.id === planilha.templateId)?.variables.map((variable) => variable.name) ?? [];
    return replyToPlanilha(planilha, campos);
  }
  return replyToRequest(lastRequest(body?.messages), templates, now);
}

function pause(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(signal.reason);
    const timer = setTimeout(resolve, ms);
    signal.addEventListener("abort", () => (clearTimeout(timer), reject(signal.reason)), { once: true });
  });
}

export function streamDemoReply({
  body,
  templates,
  now,
  signal,
  delayMs,
}: {
  body: Record<string, unknown> | null;
  templates: readonly DemoTemplate[];
  now: Date;
  signal: AbortSignal;
  delayMs: number;
}): Response {
  const reply = demoReply(body, templates, now);
  return createUIMessageStreamResponse({
    stream: createUIMessageStream({
      execute: async ({ writer }) => {
        writer.write({ type: "start" });
        writer.write({ type: "start-step" });
        // Long enough to see the Assistente think.
        await pause(delayMs * 25, signal);
        if (reply.kind === "text") {
          const id = "resposta";
          writer.write({ type: "text-start", id });
          for (const delta of reply.text.match(/\S+\s*/g) ?? []) {
            writer.write({ type: "text-delta", id, delta });
            await pause(delayMs, signal);
          }
          writer.write({ type: "text-end", id });
        } else {
          const toolCallId = crypto.randomUUID();
          writer.write({ type: "tool-input-available", toolCallId, toolName: reply.tool, input: reply.input });
          await pause(delayMs * 20, signal);
          writer.write({ type: "tool-output-available", toolCallId, output: reply.output });
        }
        writer.write({ type: "finish-step" });
        const finishReason = reply.kind === "text" ? "stop" : "tool-calls";
        writer.write({ type: "finish", finishReason, messageMetadata: { finishReason } });
      },
      onError: () => "O Assistente não conseguiu responder agora. Tente de novo.",
    }),
  });
}
