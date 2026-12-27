/** Shape checks for the Envio request bodies. No intake rules: those live in send preparation. */

import { isRecord, isStringRecord } from "@/lib/json-guards";
import type { CreateEnvioRequest, SendPreparationInput } from "@/types/envio";

export function parsePrepareBody(
  body: unknown,
): { ok: true; input: SendPreparationInput } | { ok: false; error: string } {
  if (!isRecord(body)) return { ok: false, error: "Corpo da requisição inválido" };
  const { templateId, rows, phoneColumn, columnMapping, sharedValues } = body;
  if (typeof templateId !== "string" || !templateId) {
    return { ok: false, error: "Escolha um modelo de mensagem" };
  }
  if (typeof phoneColumn !== "string" || !phoneColumn) {
    return { ok: false, error: "Informe a coluna do telefone" };
  }
  if (!Array.isArray(rows) || !rows.every(isStringRecord)) {
    return { ok: false, error: "A planilha está em um formato inválido" };
  }
  if (!isStringRecord(columnMapping)) {
    return { ok: false, error: "As colunas dos Campos estão em um formato inválido" };
  }
  if (sharedValues !== undefined && !isStringRecord(sharedValues)) {
    return { ok: false, error: "Os valores de Mesmo valor para todos estão em um formato inválido" };
  }
  return {
    ok: true,
    input: { templateId, rows, phoneColumn, columnMapping, ...(sharedValues !== undefined && { sharedValues }) },
  };
}

export function parseCreateEnvioBody(
  body: unknown,
): { ok: true; input: CreateEnvioRequest } | { ok: false; error: string } {
  const parsed = parsePrepareBody(body);
  if (!parsed.ok) return parsed;
  const { name, preparedByAssistant = false, replacesDraftId } = body as Record<string, unknown>;
  if (typeof name !== "string" || !name.trim()) {
    return { ok: false, error: "Dê um nome ao envio" };
  }
  if (typeof preparedByAssistant !== "boolean") return { ok: false, error: "Corpo da requisição inválido" };
  if (replacesDraftId !== undefined && typeof replacesDraftId !== "string") return { ok: false, error: "Corpo da requisição inválido" };
  return { ok: true, input: { ...parsed.input, name, preparedByAssistant, ...(replacesDraftId !== undefined && { replacesDraftId }) } };
}
