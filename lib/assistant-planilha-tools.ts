/**
 * The Assistente's column matching tool (docs/architecture.md). The model fills
 * only the gaps the existing matcher left; this check makes sure every
 * header it names is one the Planilha has and every Campo one the Modelo
 * has. A refusal goes back to the model as the tool result. Pure: it reads
 * nothing and writes nothing. Server-side only.
 */
import type { ToolRefusal } from "@/lib/assistant-modelo-tools";

/** Flat on purpose: Gemini refuses tool schemas that are too complex. An empty colunaTelefone keeps the current one. */
export type SetColumnMatchingInput = {
  colunaTelefone: string;
  campos: { campo: string; coluna: string }[];
};

/** An accepted matching: what the chat applies to its table, under the Operator's own edits. */
export type ColumnMatching = { colunaTelefone: string; campos: Record<string, string> };

export type SetColumnMatchingResult = { ok: true; combinacao: ColumnMatching } | ToolRefusal;

export function checkColumnMatching(
  input: SetColumnMatchingInput,
  planilha: { headers: string[]; campos: string[] },
): SetColumnMatchingResult {
  const columns = planilha.headers.join(", ");
  const notAColumn = (coluna: string) =>
    `A Planilha não tem a coluna ${coluna}. Use o nome exato de uma destas: ${columns}.`;

  const colunaTelefone = input.colunaTelefone.trim();
  if (colunaTelefone && !planilha.headers.includes(colunaTelefone)) return { ok: false, problema: notAColumn(colunaTelefone) };

  const campos: Record<string, string> = {};
  for (const { campo, coluna } of input.campos) {
    if (!planilha.campos.includes(campo)) {
      return { ok: false, problema: `O Modelo não tem o Campo ${campo}. Os Campos dele são: ${planilha.campos.join(", ")}.` };
    }
    if (campo in campos) return { ok: false, problema: `Campo ${campo}: mande uma coluna só por Campo.` };
    if (!planilha.headers.includes(coluna)) return { ok: false, problema: notAColumn(coluna) };
    campos[campo] = coluna;
  }
  return { ok: true, combinacao: { colunaTelefone, campos } };
}
