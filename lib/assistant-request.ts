/**
 * The bodies of POST /api/assistant and POST /api/assistant/outcome, read
 * before anything reaches the model. Pure, so the limits are unit-tested.
 */
import type { UIMessage } from "ai";

import { cleanPastedLine } from "@/lib/assistant-colada-tools";
import { ASSISTANT_LIMITS } from "@/lib/assistant-limits";
import { COLADA_LIMITS, type ColadaForModel } from "@/lib/assistente-colada";
import { maskSampleCell, SAMPLE_ROW_COUNT, type PlanilhaForModel } from "@/lib/assistente-planilha";
import { isRecord, isStringArray, isStringRecord } from "@/lib/json-guards";

export type AssistantRequest =
  | { ok: true; messages: UIMessage[]; planilha?: PlanilhaForModel; colada?: ColadaForModel }
  | { ok: false; status: 400 | 413; error: string };

export const INVALID_REQUEST = "Pedido inválido.";

const INVALID = { ok: false, status: 400, error: INVALID_REQUEST } as const;

/** The whole history sent back with a turn, serialized: tool results included. */
const MAX_BODY_CHARS = 64_000;

/** The Operator writes text; the Assistente's earlier turns carry text and its own tools' calls. */
const ALLOWED_PARTS: Record<UIMessage["role"], readonly string[]> = {
  user: ["text"],
  assistant: [
    "text",
    "step-start",
    "tool-get_template",
    "tool-offer_template",
    "tool-propose_template",
    "tool-set_column_matching",
    "tool-read_recipients",
  ],
  system: [],
};

function isMessage(value: unknown): value is UIMessage {
  if (!isRecord(value)) return false;
  if (typeof value.id !== "string" || (value.role !== "user" && value.role !== "assistant")) return false;
  if (!Array.isArray(value.parts)) return false;
  const allowed = ALLOWED_PARTS[value.role];
  return value.parts.every(
    (part) =>
      isRecord(part) &&
      allowed.includes(part.type as string) &&
      (part.type !== "text" || typeof part.text === "string"),
  );
}

function textLength(message: UIMessage): number {
  return message.parts.reduce((total, part) => total + (part.type === "text" ? part.text.length : 0), 0);
}

/** A Planilha wider than this, or with longer headers, is not a real class list. */
const MAX_PLANILHA_COLUMNS = 100;
const MAX_HEADER_CHARS = 200;
/** A Modelo id is a uuid; this leaves room without letting it carry text. */
const MAX_ID_CHARS = 64;
/** A sample cell only has to show what its column holds. */
const MAX_SAMPLE_CELL_CHARS = 100;

const TOO_BIG_PLANILHA = {
  ok: false,
  status: 413,
  error: "A Planilha tem colunas demais ou títulos longos demais. Confira a primeira linha dela.",
} as const;

/**
 * The Planilha the chat sends beside the messages, never inside them: the
 * headers and a few sample rows. Masked again here, so no real phone reaches
 * the model whatever the browser sent.
 */
function parsePlanilha(value: unknown): { ok: true; planilha: PlanilhaForModel } | typeof INVALID | typeof TOO_BIG_PLANILHA {
  if (!isRecord(value)) return INVALID;
  const { templateId, headers, sampleRows, phoneColumn, columnMapping, missing } = value;
  if (
    typeof templateId !== "string" ||
    !isStringArray(headers) ||
    !Array.isArray(sampleRows) ||
    !sampleRows.every(isStringArray) ||
    typeof phoneColumn !== "string" ||
    !isStringRecord(columnMapping) ||
    !isStringArray(missing)
  ) {
    return INVALID;
  }
  // Every field is bounded, so nothing beside the headers can carry a long text past the size cap.
  const mapping = Object.entries(columnMapping);
  const short = (text: string) => text.length <= MAX_HEADER_CHARS;
  if (
    headers.length > MAX_PLANILHA_COLUMNS ||
    !headers.every(short) ||
    templateId.length > MAX_ID_CHARS ||
    !short(phoneColumn) ||
    missing.length > MAX_PLANILHA_COLUMNS ||
    !missing.every(short) ||
    mapping.length > MAX_PLANILHA_COLUMNS ||
    !mapping.every(([campo, column]) => short(campo) && short(column))
  ) {
    return TOO_BIG_PLANILHA;
  }
  // The matching so far names the Planilha's own columns, as the table only offers those.
  if (!mapping.every(([, column]) => headers.includes(column))) return INVALID;
  return {
    ok: true,
    planilha: {
      templateId,
      headers,
      sampleRows: sampleRows.slice(0, SAMPLE_ROW_COUNT).map((row) =>
        headers.map((header, index) =>
          maskSampleCell((row[index] ?? "").slice(0, MAX_SAMPLE_CELL_CHARS), header === phoneColumn),
        ),
      ),
      phoneColumn,
      columnMapping,
      missing,
    },
  };
}

const TOO_BIG_COLADA = {
  ok: false,
  status: 413,
  error: `O Assistente lê até ${COLADA_LIMITS.maxModelLines} linhas por vez. Para uma lista grande, anexe uma Planilha pelo clipe.`,
} as const;

/**
 * The pasted list the chat sends beside the messages: only the lines
 * the parser could not read. They cannot be masked, since the phone is what
 * is being read, so they are bounded instead.
 */
function parseColada(value: unknown): { ok: true; colada: ColadaForModel } | typeof INVALID | typeof TOO_BIG_COLADA {
  if (!isRecord(value)) return INVALID;
  const { templateId, campos, linhas, numeros, turno } = value;
  if (
    typeof templateId !== "string" ||
    templateId.length > MAX_ID_CHARS ||
    !isStringArray(campos) ||
    !isStringArray(linhas) ||
    linhas.length === 0 ||
    (turno !== "attach" && turno !== "later")
  ) {
    return INVALID;
  }
  // A later turn's lines keep their numbers in the paste: one per line, rising, within what a paste may send.
  const numbered =
    numeros === undefined ||
    (Array.isArray(numeros) &&
      numeros.length === linhas.length &&
      numeros.every(
        (n, index) => Number.isInteger(n) && n >= 1 && n <= COLADA_LIMITS.maxModelLines && (index === 0 || n > numeros[index - 1]),
      ));
  if (!numbered) return INVALID;
  if (campos.length > MAX_PLANILHA_COLUMNS || !campos.every((campo) => campo.length <= MAX_HEADER_CHARS)) return INVALID;
  const chars = linhas.reduce((total, line) => total + line.length, 0);
  if (linhas.length > COLADA_LIMITS.maxModelLines || chars > COLADA_LIMITS.maxModelChars) return TOO_BIG_COLADA;
  // Cleaned here, before anything reaches the model: the phone check reads the same lines.
  const cleaned = linhas.map(cleanPastedLine);
  return { ok: true, colada: { templateId, campos, linhas: cleaned, ...(numeros !== undefined && { numeros: numeros as number[] }), turno } };
}

export function parseAssistantRequest(body: unknown): AssistantRequest {
  const messages = (body as { messages?: unknown } | null)?.messages;
  if (!Array.isArray(messages) || messages.length === 0 || !messages.every(isMessage)) return INVALID;
  const rawPlanilha = (body as { planilha?: unknown }).planilha;
  const planilha = rawPlanilha === undefined ? undefined : parsePlanilha(rawPlanilha);
  if (planilha && !planilha.ok) return planilha;
  const rawColada = (body as { colada?: unknown }).colada;
  const colada = rawColada === undefined ? undefined : parseColada(rawColada);
  if (colada && !colada.ok) return colada;
  if (messages.at(-1)?.role !== "user") return INVALID;
  const recent = messages.slice(-ASSISTANT_LIMITS.maxPastMessages);
  if (
    messages.some((message) => textLength(message) > ASSISTANT_LIMITS.maxMessageChars) ||
    JSON.stringify(recent).length > MAX_BODY_CHARS
  ) {
    const limit = ASSISTANT_LIMITS.maxMessageChars.toLocaleString("pt-BR");
    return { ok: false, status: 413, error: `A mensagem passou de ${limit} caracteres. Escreva só o que o aviso precisa.` };
  }
  // The Planilha and the pasted list count toward the same total as the messages they travel with.
  const overTotal = (beside: object) => JSON.stringify({ messages: recent, ...beside }).length > MAX_BODY_CHARS;
  if (planilha && overTotal({ planilha: planilha.planilha })) return TOO_BIG_PLANILHA;
  if (colada && overTotal({ planilha: planilha?.planilha, colada: colada.colada })) return TOO_BIG_COLADA;
  return {
    ok: true,
    messages: recent,
    ...(planilha && { planilha: planilha.planilha }),
    ...(colada && { colada: colada.colada }),
  };
}

/** What the Operator did with an offer. Only this reaches the log, never the offer itself. */
export type AssistantOutcome = "accepted" | "refused";

export function parseAssistantOutcome(body: unknown): AssistantOutcome | null {
  const outcome = (body as { outcome?: unknown } | null)?.outcome;
  return outcome === "accepted" || outcome === "refused" ? outcome : null;
}
