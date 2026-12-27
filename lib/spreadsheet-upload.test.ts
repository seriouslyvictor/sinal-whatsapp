import * as ExcelJS from "exceljs";
import { describe, expect, it } from "vitest";

import { parseSpreadsheetFile, SPREADSHEET_ERRORS } from "@/lib/spreadsheet-upload";

async function workbookFile(
  rows: (string | number | null)[][],
  filename = "contatos.xlsx",
): Promise<File> {
  const workbook = new ExcelJS.Workbook();
  const worksheet = workbook.addWorksheet("Contatos");
  rows.forEach((row) => worksheet.addRow(row));
  const contents = await workbook.xlsx.writeBuffer();

  return new File([contents], filename, {
    type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  });
}

describe("parseSpreadsheetFile", () => {
  it("parses a valid .xlsx file and detects the phone column", async () => {
    const file = await workbookFile([
      ["Nome", "WhatsApp", "Turma"],
      ["Ana", "11 98765-4321", "3A"],
      ["Bruno", "21 99876-5400", "3B"],
    ]);

    const result = await parseSpreadsheetFile(file);

    expect(result).toEqual({
      ok: true,
      fileName: "contatos.xlsx",
      headers: ["Nome", "WhatsApp", "Turma"],
      rows: [
        { Nome: "Ana", WhatsApp: "11 98765-4321", Turma: "3A" },
        { Nome: "Bruno", WhatsApp: "21 99876-5400", Turma: "3B" },
      ],
      totalRows: 2,
      phoneColumn: "WhatsApp",
    });
  });

  it("parses a valid .csv file and detects the phone column", async () => {
    const file = new File(
      ["Nome;Celular\nAna;(11) 98765-4321\nBruno;(21) 99876-5400\n"],
      "turma.csv",
      { type: "text/csv" },
    );

    const result = await parseSpreadsheetFile(file);

    expect(result).toEqual({
      ok: true,
      fileName: "turma.csv",
      headers: ["Nome", "Celular"],
      rows: [
        { Nome: "Ana", Celular: "(11) 98765-4321" },
        { Nome: "Bruno", Celular: "(21) 99876-5400" },
      ],
      totalRows: 2,
      phoneColumn: "Celular",
    });
  });

  it("returns an empty phoneColumn string when no column contains valid phones", async () => {
    const file = new File(["Nome,Email\nAna,ana@escola.br\nBruno,bruno@escola.br\n"], "emails.csv", {
      type: "text/csv",
    });

    const result = await parseSpreadsheetFile(file);

    expect(result).toEqual({
      ok: true,
      fileName: "emails.csv",
      headers: ["Nome", "Email"],
      rows: [
        { Nome: "Ana", Email: "ana@escola.br" },
        { Nome: "Bruno", Email: "bruno@escola.br" },
      ],
      totalRows: 2,
      phoneColumn: "",
    });
  });

  it("maps unsupported or invalid files to the Portuguese format error", async () => {
    const file = new File(["plain text"], "notas.txt", { type: "text/plain" });

    const result = await parseSpreadsheetFile(file);

    expect(result).toEqual({
      ok: false,
      error: SPREADSHEET_ERRORS.invalidFormat,
    });
  });

  it("maps spreadsheets with headers only (zero data rows) to the empty-sheet error", async () => {
    const file = await workbookFile([["Nome", "Telefone"]], "vazia.xlsx");

    const result = await parseSpreadsheetFile(file);

    expect(result).toEqual({
      ok: false,
      error: SPREADSHEET_ERRORS.empty,
    });
  });

  it("catches unexpected read exceptions and returns the Portuguese read error", async () => {
    const file = new File(["Nome,Telefone\nAna,11987654321\n"], "turma.csv", {
      type: "text/csv",
    });

    const result = await parseSpreadsheetFile(file, {
      parseFile: async () => {
        throw new Error("disk read failed");
      },
    });

    expect(result).toEqual({
      ok: false,
      error: SPREADSHEET_ERRORS.readFailed,
    });
  });
});
