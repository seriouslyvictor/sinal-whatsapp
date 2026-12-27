/**
 * The Assistente's read_recipients tool (docs/architecture.md): the model reads the
 * pasted lines the existing parser could not, and this check decides what of
 * its answer reaches the table. A malformed answer goes back to the model as
 * the tool result. A phone that is not a whole number in the lines the row
 * came from is not accepted (a swapped digit is still a valid number, so the
 * notice would reach a stranger): its lines are shown as unread instead.
 * Pure: it reads and writes nothing. Server-side only.
 */
import type { ToolRefusal } from "@/lib/assistant-modelo-tools";
import { COLADA_LIMITS, phoneRuns } from "@/lib/assistente-colada";

/** Flat on purpose: Gemini refuses tool schemas that are too complex. Lines are numbered from 1. */
export type ReadRecipientsInput = {
  destinatarios: { linhas: number[]; nome: string; telefone: string; campos: { campo: string; valor: string }[] }[];
  naoLidas: number[];
};

/** One Recipient as the table takes it: the phone as digits found in the text. */
export type ColadaRecipient = { linhas: number[]; nome: string; telefone: string; campos: Record<string, string> };

/** An accepted reading: what the chat puts in its table, under the Operator's own edits. */
export type ColadaReading = {
  destinatarios: ColadaRecipient[];
  /** Lines the model could not place, and those whose phone was not in the text. */
  naoLidas: number[];
  /** How many phones were dropped because the text does not have them. A count, for the log. */
  telefonesFora: number;
};

export type ReadRecipientsResult =
  | {
      ok: true;
      leitura: ColadaReading;
      /** Lines no call of this turn has read yet: the model is asked for them next. */
      faltam: number[];
    }
  | ToolRefusal;

/**
 * What the tool reads against: the lines the model was given, and the Campos
 * it fills per person. `numeros` holds each line's number in the paste when a
 * later turn sent only some; without it the lines are 1 to linhas.length.
 */
export type ColadaForTool = { linhas: string[]; numeros?: number[]; campos: string[] };

const MAX_VALUE_CHARS = 100;

/**
 * Control characters, the Unicode line and paragraph separators and the
 * direction overrides, which can hide or reorder text: each becomes a space,
 * so one pasted line stays one line of plain text. Digits are untouched.
 */
const UNSAFE_CHARS = new RegExp(String.raw`[\u0000-\u001F\u007F-\u009F\u2028\u2029\u200E\u200F\u202A-\u202E\u2066-\u2069\uFEFF]`, "g");

export function cleanPastedLine(line: string): string {
  return line.replace(UNSAFE_CHARS, " ").replace(/ {2,}/g, " ").trim();
}

const digits = (text: string) => text.replace(/\D/g, "");

/**
 * A phone without the formatting a list may or may not carry: a leading 0
 * (trunk prefix) and the +55 country code.
 */
function nationalDigits(phone: string): string {
  const all = digits(phone).replace(/^0+/, "");
  return all.startsWith("55") && all.length >= 12 ? all.slice(2) : all;
}

/**
 * The phone as written in one of the row's own lines, or null when none of
 * them has it. Only a whole number in the text counts: a phone that is part
 * of one (a digit dropped) or runs across two is not the one pasted.
 */
function phoneInLines(telefone: string, lines: string[]): string | null {
  const wanted = nationalDigits(telefone);
  if (wanted.length < 8) return null;
  const found = lines.some((line) => phoneRuns(line).some((run) => wholePieces(run).some((piece) => nationalDigits(piece) === wanted)));
  return found ? wanted : null;
}

/**
 * A run and its whole space-separated stretches: a run can take in a digit
 * written after the phone ("11 98712-4410 (3A)" runs on to "(3"), so the
 * phone is one of its stretches. A stretch never splits a group of digits.
 */
/**
 * The run itself, then the run with a short trailing note dropped ("11 98712-4410 (3"
 * from "(3A)"). Only a tail under 8 digits may go, so a piece never joins or splits
 * two phones, and the work stays linear in the run's groups.
 */
function wholePieces(run: string): string[] {
  const groups = run.split(/\s+/);
  const pieces: string[] = [];
  for (let to = groups.length; to >= 1; to--) {
    const tailDigits = groups.slice(to).join("").replace(/\D/g, "").length;
    if (tailDigits >= 8) break;
    pieces.push(groups.slice(0, to).join(" "));
  }
  return pieces;
}

function badValue(value: string): boolean {
  return /[\r\n]/.test(value) || value.trim().length > MAX_VALUE_CHARS;
}

/**
 * Checks one read_recipients call. `lidas` holds the lines this turn has read
 * so far, when the turn reads a freshly pasted list; it is null on a later
 * turn, where a correction re-reads only the lines it names.
 */
export function checkReadRecipients(
  input: ReadRecipientsInput,
  lista: ColadaForTool,
  lidas: Set<number> | null,
): ReadRecipientsResult {
  const numeros = lista.numeros ?? lista.linhas.map((_, index) => index + 1);
  const textOf = new Map(numeros.map((n, index) => [n, lista.linhas[index]]));
  const touched = new Set([...input.destinatarios.flatMap((row) => row.linhas), ...input.naoLidas]);
  for (const linha of touched) {
    if (!textOf.has(linha)) {
      const range = lista.numeros ? `As linhas são: ${numeros.join(", ")}.` : `As linhas vão de 1 a ${numeros.length}.`;
      return { ok: false, problema: `A lista não tem a linha ${linha}. ${range}` };
    }
  }
  if (touched.size > COLADA_LIMITS.chunkLines) {
    return {
      ok: false,
      problema: `Leia no máximo ${COLADA_LIMITS.chunkLines} linhas por chamada. Chame read_recipients de novo com as outras.`,
    };
  }

  const destinatarios: ColadaRecipient[] = [];
  const naoLidas = new Set(input.naoLidas);
  let telefonesFora = 0;
  for (const row of input.destinatarios) {
    if (row.linhas.length === 0) return { ok: false, problema: `Diga de que linha veio ${row.nome}.` };
    if (badValue(row.nome) || row.campos.some(({ valor }) => badValue(valor))) {
      return { ok: false, problema: `Escreva cada valor em uma linha, até ${MAX_VALUE_CHARS} caracteres.` };
    }
    const campos: Record<string, string> = {};
    for (const { campo, valor } of row.campos) {
      if (!lista.campos.includes(campo)) {
        const allowed = lista.campos.length > 0 ? `Os Campos da lista são: ${lista.campos.join(", ")}.` : "Esta lista não tem outros Campos.";
        return { ok: false, problema: `A lista não tem o Campo ${campo}. ${allowed}` };
      }
      campos[campo] = valor.trim();
    }
    const telefone = phoneInLines(row.telefone, row.linhas.map((linha) => textOf.get(linha) ?? ""));
    if (!telefone) {
      telefonesFora++;
      row.linhas.forEach((linha) => naoLidas.add(linha));
      continue;
    }
    destinatarios.push({ linhas: row.linhas, nome: row.nome.trim(), telefone, campos });
  }
  // A line can hold a row read and a phone dropped: it is still shown, so the dropped person is not lost.
  touched.forEach((linha) => lidas?.add(linha));
  const faltam = lidas ? numeros.filter((linha) => !lidas.has(linha)) : [];
  return {
    ok: true,
    leitura: { destinatarios, naoLidas: [...naoLidas].sort((a, b) => a - b), telefonesFora },
    faltam,
  };
}
