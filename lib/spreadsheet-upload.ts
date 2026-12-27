/**
 * Shared client-safe spreadsheet upload helper.
 *
 * Wraps `parseXLSXFile` with consistent Portuguese error messages, empty-sheet
 * validation, exception handling, and default phone-column detection.
 */

import { detectPhoneColumn } from "@/lib/phone-column-detector";
import { parseXLSXFile } from "@/lib/xlsx-parser";

export const SPREADSHEET_ACCEPT = ".xlsx,.xls,.csv";

export const SPREADSHEET_ERRORS = {
  invalidFormat:
    "Não foi possível ler a planilha. Use um arquivo .xlsx, .xls ou .csv de até 10 MB.",
  empty: "A planilha está vazia.",
  readFailed: "Não foi possível ler a planilha.",
} as const;

export type SpreadsheetParseResult =
  | {
      ok: true;
      fileName: string;
      headers: string[];
      rows: Record<string, string>[];
      totalRows: number;
      phoneColumn: string;
    }
  | {
      ok: false;
      error: string;
    };

export interface ParseSpreadsheetOptions {
  parseFile?: typeof parseXLSXFile;
}

export async function parseSpreadsheetFile(
  file: File,
  options?: ParseSpreadsheetOptions,
): Promise<SpreadsheetParseResult> {
  const parseFile = options?.parseFile ?? parseXLSXFile;

  try {
    const parsed = await parseFile(file);
    if (parsed.error) {
      return { ok: false, error: SPREADSHEET_ERRORS.invalidFormat };
    }
    if (parsed.totalRows === 0) {
      return { ok: false, error: SPREADSHEET_ERRORS.empty };
    }

    const detection = detectPhoneColumn(parsed.data, parsed.headers);
    return {
      ok: true,
      fileName: file.name,
      headers: parsed.headers,
      rows: parsed.data,
      totalRows: parsed.totalRows,
      phoneColumn: detection.columnName ?? "",
    };
  } catch {
    return { ok: false, error: SPREADSHEET_ERRORS.readFailed };
  }
}
