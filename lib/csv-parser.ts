/**
 * Reads a .csv Planilha into a 2D array for xlsx-parser.ts. Client-safe.
 */

/** UTF-8 (with or without a BOM), else Windows-1252, which Excel in Portuguese saves a .csv in. */
export function decodeText(arrayBuffer: ArrayBuffer): string {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(arrayBuffer).replace(/^﻿/, "");
  } catch {
    return new TextDecoder("windows-1252").decode(arrayBuffer);
  }
}

/**
 * A .csv as a 2D array. The separator is the one the header line uses most,
 * semicolon (Excel in Portuguese) or comma; quoted fields may hold either,
 * line breaks and doubled quotes.
 */
export function parseCSV(text: string): string[][] {
  const firstLine = text.split(/\r?\n/, 1)[0] ?? "";
  const count = (char: string) => firstLine.split(char).length - 1;
  const separator = count(";") >= count(",") ? ";" : ",";
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (quoted) {
      if (char === '"' && text[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (char === '"') {
        quoted = false;
      } else {
        cell += char;
      }
    } else if (char === '"') {
      quoted = true;
    } else if (char === separator) {
      row.push(cell);
      cell = "";
    } else if (char === "\n" || char === "\r") {
      if (char === "\r" && text[i + 1] === "\n") i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else {
      cell += char;
    }
  }
  if (cell !== "" || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
}
