import { describe, expect, it } from "vitest";

import { readRecipientList } from "@/lib/recipient-list";

const table = (text: string) => {
  const { headers, rows } = readRecipientList(text);
  return [headers, ...rows.map((row) => headers.map((header) => row[header]))];
};

describe("readRecipientList", () => {
  it("uses the titles of cells copied from a spreadsheet", () => {
    expect(table("Pessoa\tWhatsApp\tOficina\nRita Alves\t(31) 98412-7306\tCerâmica\nCaio\t51 99173-2048\tFoto")).toEqual([
      ["Pessoa", "WhatsApp", "Oficina"],
      ["Rita Alves", "(31) 98412-7306", "Cerâmica"],
      ["Caio", "51 99173-2048", "Foto"],
    ]);
  });

  it("finds the phone and name columns of a grid without titles", () => {
    expect(table("12;31984127306;Rita Alves\r\n15;51991732048;Caio")).toEqual([
      ["Coluna 1", "Telefone", "Nome"],
      ["12", "31984127306", "Rita Alves"],
      ["15", "51991732048", "Caio"],
    ]);
  });

  it("gives blank and repeated titles a name of their own, and fills short rows", () => {
    expect(table("Nome\tFone\tFone\t\nRita\t31984127306")).toEqual([
      ["Nome", "Fone", "Fone (2)", "Coluna 4"],
      ["Rita", "31984127306", "", ""],
    ]);
  });

  it.each([
    ["Rita Alves - 31 98412-7306", "Rita Alves", "31 98412-7306"],
    ["+55 (31) 98412-7306, Rita", "Rita", "+55 (31) 98412-7306"],
    ["Ana-Lia: 98412-7306", "Ana-Lia", "98412-7306"],
    ["Rita 2 31984127306", "Rita", "2 31984127306"],
  ])("reads the line %j", (line, name, phone) => {
    expect(table(line)).toEqual([["Nome", "Telefone"], [name, phone]]);
  });

  it("skips a title line, but never a person without a phone", () => {
    expect(table("Nome Telefone\nCaio\nRita 31 98412-7306")).toEqual([
      ["Nome", "Telefone"],
      ["Caio", ""],
      ["Rita", "31 98412-7306"],
    ]);
  });

  it("is empty for blank text", () => {
    expect(readRecipientList("\n  \n")).toEqual({ headers: [], rows: [] });
  });
});
