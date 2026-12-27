/**
 * A list of Destinatários pasted in the Assistente chat. The existing
 * parser (lib/recipient-list.ts) reads it first, in the browser; only the
 * lines it could not read go to the model, which answers through
 * read_recipients (lib/assistant-colada-tools.ts). The table shows both, the
 * rows the model read marked, and every line nobody could place. Pure and
 * client-safe.
 */
import type { ColadaReading } from "@/lib/assistant-colada-tools";
import { planilhaAsEdited, readPlanilha } from "@/lib/assistente-planilha";
import { matchColumnsToCampos } from "@/lib/column-matching";
import { NAME_COLUMN, numberStretches, PHONE_COLUMN, readRecipientList } from "@/lib/recipient-list";
import type { ContactRow, HandoffPlanilha, SharedValues } from "@/types/envio";

/** Code defaults: a list longer than this is a Planilha's job. */
export const COLADA_LIMITS = {
  /** The whole pasted text, in characters. */
  maxChars: 20_000,
  /** Lines one request may send to the model. */
  maxModelLines: 60,
  /** Their characters, together. */
  maxModelChars: 6_000,
  /** Lines the model reads per read_recipients call, so each call's output stays small. */
  chunkLines: 20,
} as const;

export const NAME_HEADER = NAME_COLUMN;
export const PHONE_HEADER = PHONE_COLUMN;

/** The name a pasted list goes by in the table and on Confira. */
export const COLADA_FILE_NAME = "Lista colada";

const TOO_BIG = "Para uma lista grande, anexe uma Planilha pelo clipe.";

export type PastedRead =
  | {
      ok: true;
      headers: string[];
      /** What the parser read, in the order pasted. */
      rows: ContactRow[];
      /** The lines it could not read, for the model. Empty means no model call. */
      linhas: string[];
      /** The Campos the model fills per person, beside the name and phone; each has its own column. */
      campos: string[];
      /** The phone column when the paste fixes it (free-form lines); empty lets the detector find it. */
      phoneColumn: string;
    }
  | { ok: false; problema: string };

/** Digit runs long enough to be a phone. */
export function phoneRuns(line: string): string[] {
  return numberStretches(line).filter((run) => run.replace(/\D/g, "").length >= 8);
}

/** A name the parser can be trusted with: letters only, a few words, no note beside it. */
const PLAIN_NAME = /^\p{L}[\p{L}'.-]*(?: \p{L}[\p{L}'.-]*){0,5}$/u;
const HEADER_WORDS = /^(?:(?:nome|telefone|celular|whatsapp|fone|contato|n[uú]mero)s?\s*)+$/iu;

/** One name and one clear phone, and nothing else: the parser reads it on its own. */
function plainLine(line: string): ContactRow | null {
  const runs = phoneRuns(line);
  if (runs.length !== 1) return null;
  const digits = runs[0].replace(/\D/g, "").length;
  if (digits < 10 || digits > 13) return null;
  // A separator left between words once the phone is out marks a note beside the name ("Lia - mãe da Bia").
  const rest = line.replace(runs[0], " ").replace(/^[\s,;:|/–—-]+|[\s,;:|/–—-]+$/g, "");
  if (/[,;:|/()–—]|\s-\s/.test(rest)) return null;
  const [row] = readRecipientList(line).rows;
  return row && PLAIN_NAME.test(row[NAME_HEADER] ?? "") ? row : null;
}

function plural(count: number, one: string, many: string): string {
  return `${count.toLocaleString("pt-BR")} ${count === 1 ? one : many}`;
}

/**
 * Splits a paste into what the parser read and the lines left for the model.
 * Cells copied from a spreadsheet (tabs or semicolons) are the parser's alone.
 * Free-form lines are read one by one: a line with one name and one phone is
 * the parser's; a line with several people, a note, no phone or anything else
 * goes to the model.
 */
export function readPastedText(text: string, campos: string[], sharedValues: SharedValues): PastedRead {
  if (text.length > COLADA_LIMITS.maxChars) {
    return { ok: false, problema: `A lista passou de ${COLADA_LIMITS.maxChars.toLocaleString("pt-BR")} caracteres. ${TOO_BIG}` };
  }
  const lines = text.split(/\r?\n/).map((line) => line.trim()).filter((line) => line !== "");
  if (lines.length === 0) return { ok: false, problema: "Cole a lista de Destinatários." };

  const delimited = lines.some((line) => line.includes("\t")) || lines.every((line) => line.includes(";"));
  if (delimited) {
    const { headers, rows } = readRecipientList(text);
    return { ok: true, headers, rows, linhas: [], campos: [], phoneColumn: "" };
  }

  const fromList = campos.filter((campo) => sharedValues[campo] === undefined);
  const nameCampo = Object.keys(matchColumnsToCampos(fromList, [NAME_HEADER]))[0];
  const perPerson = fromList.filter((campo) => campo !== nameCampo && campo !== NAME_HEADER && campo !== PHONE_HEADER);
  const headers = [NAME_HEADER, PHONE_HEADER, ...perPerson];
  const blank = Object.fromEntries(perPerson.map((campo) => [campo, ""]));

  const rows: ContactRow[] = [];
  const linhas: string[] = [];
  lines.forEach((line, index) => {
    if (index === 0 && HEADER_WORDS.test(line)) return;
    const row = plainLine(line);
    if (row) rows.push({ ...row, ...blank });
    else linhas.push(line);
  });

  const chars = linhas.reduce((total, line) => total + line.length, 0);
  if (linhas.length > COLADA_LIMITS.maxModelLines || chars > COLADA_LIMITS.maxModelChars) {
    return {
      ok: false,
      problema: `O Assistente precisaria ler ${plural(linhas.length, "linha", "linhas")} desta lista, e lê até ${COLADA_LIMITS.maxModelLines} por vez. ${TOO_BIG}`,
    };
  }
  return { ok: true, headers, rows, linhas, campos: perPerson, phoneColumn: PHONE_HEADER };
}

export type ColadaRead = Extract<PastedRead, { ok: true }>;

/**
 * What the Operator changed by hand in the table: the phone column, a Campo's
 * column ("" clears it), and cells by row key. Keyed by row, not position, so
 * an edit stays on its person when a chat correction re-reads other lines.
 */
export type ColadaCorrections = {
  phoneColumn?: string;
  columnMapping: Record<string, string>;
  cells: Record<string, ContactRow>;
};

export const NO_COLADA_CORRECTIONS: ColadaCorrections = { columnMapping: {}, cells: {} };

export type ColadaTable = {
  planilha: HandoffPlanilha;
  /** Per row: read by the model, so the Operator knows which ones to check. */
  lidasPeloAssistente: boolean[];
  /** The text of every line nobody placed, as pasted. */
  naoLidas: string[];
  /** Per row: the key its corrections are kept under. */
  keys: string[];
};

type LiveRow = { key: string; linhas: number[]; row: ContactRow };

/**
 * The table the chat shows and hands to Confira: the parser's rows, then the
 * model's, every reading applied in order (a later one replaces the rows of
 * the lines it touches), and the Operator's corrections over all of them.
 * While the model still reads (`pending`), lines no reading placed are not
 * yet unread.
 */
export function coladaAsTable(
  read: ColadaRead,
  readings: readonly ColadaReading[],
  corrections: ColadaCorrections,
  campos: string[],
  { pending }: { pending: boolean },
): ColadaTable {
  let live: LiveRow[] = [];
  const unread = new Set<number>();
  const blank = Object.fromEntries(read.campos.map((campo) => [campo, ""]));
  for (const reading of readings) {
    const touched = new Set([...reading.destinatarios.flatMap((row) => row.linhas), ...reading.naoLidas]);
    live = live.filter((row) => !row.linhas.some((linha) => touched.has(linha)));
    touched.forEach((linha) => unread.delete(linha));
    reading.naoLidas.forEach((linha) => unread.add(linha));
    const ordinal = new Map<number, number>();
    for (const person of reading.destinatarios) {
      const first = Math.min(...person.linhas);
      const k = ordinal.get(first) ?? 0;
      ordinal.set(first, k + 1);
      const values = Object.fromEntries(read.campos.map((campo) => [campo, person.campos[campo] ?? ""]));
      live.push({ key: `m${first}.${k}`, linhas: person.linhas, row: { [NAME_HEADER]: person.nome, [PHONE_HEADER]: person.telefone, ...values } });
    }
  }
  if (!pending) {
    const placed = new Set(live.flatMap((row) => row.linhas));
    read.linhas.forEach((_, index) => {
      if (!placed.has(index + 1)) unread.add(index + 1);
    });
  }
  live.sort((a, b) => Math.min(...a.linhas) - Math.min(...b.linhas) || a.key.localeCompare(b.key));

  const all = [
    ...read.rows.map((row, index) => ({ key: `p${index}`, row: { ...blank, ...row }, model: false })),
    ...live.map(({ key, row }) => ({ key, row, model: true })),
  ];
  const keys = all.map((entry) => entry.key);
  const detected = readPlanilha(COLADA_FILE_NAME, read.headers, all.map((entry) => entry.row), campos);
  const base = read.phoneColumn ? { ...detected, phoneColumn: read.phoneColumn } : detected;
  const cells: Record<number, ContactRow> = {};
  keys.forEach((key, index) => {
    if (corrections.cells[key]) cells[index] = corrections.cells[key];
  });
  return {
    planilha: planilhaAsEdited(base, [], { phoneColumn: corrections.phoneColumn, columnMapping: corrections.columnMapping, cells }),
    lidasPeloAssistente: all.map((entry) => entry.model),
    naoLidas: [...unread].sort((a, b) => a - b).map((linha) => read.linhas[linha - 1]),
    keys,
  };
}

/** The Operator's correction of one cell, kept under the row's key. */
export function editColadaCell(
  corrections: ColadaCorrections,
  table: Pick<ColadaTable, "keys">,
  rowIndex: number,
  header: string,
  value: string,
): ColadaCorrections {
  const key = table.keys[rowIndex];
  if (key === undefined) return corrections;
  return { ...corrections, cells: { ...corrections.cells, [key]: { ...corrections.cells[key], [header]: value } } };
}

type PartLike = { type: string; state?: string; toolCallId?: string; output?: unknown };

/** The accepted read_recipients results in a reply, in order. */
export function acceptedReadings(message: { parts: readonly PartLike[] }): ColadaReading[] {
  return message.parts.flatMap((part) => {
    if (part.type !== "tool-read_recipients" || part.state !== "output-available") return [];
    const output = part.output as { ok?: unknown; leitura?: ColadaReading } | undefined;
    return output?.ok === true && output.leitura ? [output.leitura] : [];
  });
}

/**
 * What one request carries of a pasted list, beside the messages and never
 * inside them: lines the parser could not read, and the Campos the model
 * fills per person. The turn that pastes it carries every such line. A later
 * turn carries only the lines the Operator's message names (linesNamedIn),
 * under their own numbers in `numeros`, so a chat correction re-reads only
 * the affected lines and the list is not sent again on every turn.
 */
export type ColadaForModel = {
  templateId: string;
  campos: string[];
  linhas: string[];
  /** The 1-based number of each line in the paste, when only some are sent. Absent: 1 to linhas.length. */
  numeros?: number[];
  turno: "attach" | "later";
};

/** Words too common to tie a message to a line. */
const COMMON_WORDS = new Set(
  "que com para pra por uma umas uns dos das nos nas num numa nao sim ele ela eles elas seu sua seus suas tem esta este essa esse isso aqui ali mas mais muito pode linha linhas lista telefone telefones numero nome".split(
    " ",
  ),
);

const fold = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

const wordsOf = (text: string) => new Set((fold(text).match(/\p{L}{3,}/gu) ?? []).filter((word) => !COMMON_WORDS.has(word)));

/**
 * The lines a message names: those sharing a word (a name, a note) or four
 * or more digits of a number with it, each with the line before and after,
 * since one person can take two lines (a name, then the phone). 1-based.
 */
function linesNamedIn(message: string, linhas: string[]): number[] {
  const words = wordsOf(message);
  const numbers = numberStretches(message).map((run) => run.replace(/\D/g, "")).filter((d) => d.length >= 4);
  const named = new Set<number>();
  linhas.forEach((line, index) => {
    const lineDigits = line.replace(/\D/g, "");
    const hit = [...wordsOf(line)].some((word) => words.has(word)) || numbers.some((d) => lineDigits.includes(d));
    if (!hit) return;
    for (const n of [index, index + 1, index + 2]) if (n >= 1 && n <= linhas.length) named.add(n);
  });
  return [...named].sort((a, b) => a - b);
}

export function coladaForTurn(
  read: ColadaRead,
  templateId: string,
  turno: "attach" | "later",
  /** The Operator's message on a later turn, which picks the lines sent. */
  message = "",
): ColadaForModel | null {
  if (read.linhas.length === 0) return null;
  if (turno === "attach") return { templateId, campos: read.campos, linhas: read.linhas, turno };
  const numeros = linesNamedIn(message, read.linhas);
  if (numeros.length === 0) return null;
  return { templateId, campos: read.campos, linhas: numeros.map((n) => read.linhas[n - 1]), numeros, turno };
}
