/**
 * Turns text typed or pasted by the Operator into the same shape a Planilha
 * has. Text with tabs or semicolons is a grid; anything else is one Recipient
 * per line, wherever the phone sits in it. Pure and client-safe.
 */
import type { ContactRow } from "@/types/envio";

export type RecipientList = { headers: string[]; rows: ContactRow[] };

type Grid = { titles: string[]; records: string[][] };

export const NAME_COLUMN = "Nome";
export const PHONE_COLUMN = "Telefone";

/** Fewer digits than this is a room, a date or a class, not a phone. */
const PHONE_DIGITS = 8;
const EDGE_PUNCTUATION = /^[\s\p{Pd},;:|/]+|[\s\p{Pd},;:|/]+$/gu;
const TITLE_LINE = /^(?:(?:nome|telefone|celular|whatsapp|fone|contato|n[uú]mero)s?[\s,/|]*)+$/iu;

const digitsIn = (text: string) => text.match(/\d/g)?.length ?? 0;
const isPhoneLike = (text: string) => digitsIn(text) >= PHONE_DIGITS;

/** Every stretch of a line written the way people write numbers, in order. */
export function numberStretches(line: string): string[] {
  return line.match(/[+(]*\d(?:[\s().-]*\d)*/g) ?? [];
}

function readLine(line: string): string[] {
  let phone = "";
  for (const stretch of numberStretches(line)) if (digitsIn(stretch) > digitsIn(phone)) phone = stretch;
  // One or two digits belong to the name ("Turma 5"), not to a phone.
  if (digitsIn(phone) <= 2) return [line, ""];
  const at = line.indexOf(phone);
  const around = [line.slice(0, at), line.slice(at + phone.length)];
  const name = around.map((part) => part.replace(EDGE_PUNCTUATION, "")).filter(Boolean).join(" ");
  return [name, phone];
}

function readLines(lines: string[]): Grid {
  const people = TITLE_LINE.test(lines[0]) ? lines.slice(1) : lines;
  return { titles: [NAME_COLUMN, PHONE_COLUMN], records: people.map(readLine) };
}

/** Titles for a grid without its own: the column with most phones, then the first one made of words. */
function guessTitles(records: string[][], width: number): string[] {
  const phones = Array<number>(width).fill(0);
  const words = Array<number>(width).fill(0);
  for (const record of records) {
    record.forEach((cell, column) => {
      if (isPhoneLike(cell)) phones[column] += 1;
      else if (/\p{L}/u.test(cell)) words[column] += 1;
    });
  }
  const titles = phones.map((_, column) => `Coluna ${column + 1}`);
  const phoneColumn = phones.indexOf(Math.max(...phones));
  const nameColumn = words.findIndex((count, column) => column !== phoneColumn && count * 2 > records.length);
  titles[phoneColumn] = PHONE_COLUMN;
  if (nameColumn >= 0) titles[nameColumn] = NAME_COLUMN;
  return titles;
}

/** A row is keyed by title, so blank and repeated titles get one of their own. */
function distinctTitles(titles: string[]): string[] {
  const taken: string[] = [];
  titles.forEach((title, column) => {
    const base = title || `Coluna ${column + 1}`;
    let candidate = base;
    let copy = 1;
    while (taken.includes(candidate)) candidate = `${base} (${++copy})`;
    taken.push(candidate);
  });
  return taken;
}

function readGrid(lines: string[], separator: string): Grid {
  const cells = lines.map((line) => line.split(separator).map((cell) => cell.trim()));
  const width = Math.max(...cells.map((record) => record.length));
  const [first, ...others] = cells;
  const firstIsTitles = !first.some(isPhoneLike) && others.some((record) => record.some(isPhoneLike));
  if (!firstIsTitles) return { titles: guessTitles(cells, width), records: cells };
  const titles = Array.from({ length: width }, (_, column) => first[column] ?? "");
  return { titles: distinctTitles(titles), records: others };
}

function separatorOf(lines: string[]): string | null {
  if (lines.some((line) => line.includes("\t"))) return "\t";
  return lines.every((line) => line.includes(";")) ? ";" : null;
}

export function readRecipientList(text: string): RecipientList {
  const lines = text.split(/\r\n|\r|\n/).filter((line) => line.trim());
  if (!lines.length) return { headers: [], rows: [] };
  const separator = separatorOf(lines);
  const { titles, records } = separator ? readGrid(lines, separator) : readLines(lines.map((line) => line.trim()));
  return {
    headers: titles,
    rows: records.map((record) => {
      const row: ContactRow = {};
      titles.forEach((title, column) => { row[title] = record[column] ?? ""; });
      return row;
    }),
  };
}
