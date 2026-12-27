import { describe, expect, it } from "vitest";

import { coladaAsTable, coladaForTurn, editColadaCell, NO_COLADA_CORRECTIONS, readPastedText } from "@/lib/assistente-colada";

const CAMPOS = ["nome", "turma", "data"];

describe("a list pasted in the chat", () => {
  it("is read by the existing parser alone when every line is one name and one phone", () => {
    const read = readPastedText("Ana Souza 11 98765-0101\nBruno Lima - (21) 99876-0202", CAMPOS, { data: "15/11" });

    expect(read).toEqual({
      ok: true,
      headers: ["Nome", "Telefone", "turma"],
      rows: [
        { Nome: "Ana Souza", Telefone: "11 98765-0101", turma: "" },
        { Nome: "Bruno Lima", Telefone: "(21) 99876-0202", turma: "" },
      ],
      linhas: [],
      campos: ["turma"],
      phoneColumn: "Telefone",
    });
  });

  it("reads cells copied from a spreadsheet with the parser alone, keeping their header row", () => {
    const read = readPastedText("Nome\tCelular\tTurma\nAna Souza\t11987650101\t3A", CAMPOS, {});

    expect(read).toMatchObject({
      ok: true,
      headers: ["Nome", "Celular", "Turma"],
      rows: [{ Nome: "Ana Souza", Celular: "11987650101", Turma: "3A" }],
      linhas: [],
    });
  });

  it("leaves for the model only the lines the parser could not read", () => {
    const read = readPastedText(
      [
        "Ana Souza 11 98765-0101",
        "João Silva 11 98765-4321, Maria (mãe do Pedro) 11 91234-5678",
        "[12/11/26 10:15] Carla: 21 99876-0303",
        "Davi Reis",
        "11 97654-3210",
        "Bruno Lima 21 99876-0202",
      ].join("\n"),
      CAMPOS,
      {},
    );

    expect(read).toEqual({
      ok: true,
      headers: ["Nome", "Telefone", "turma", "data"],
      rows: [
        { Nome: "Ana Souza", Telefone: "11 98765-0101", turma: "", data: "" },
        { Nome: "Bruno Lima", Telefone: "21 99876-0202", turma: "", data: "" },
      ],
      linhas: [
        "João Silva 11 98765-4321, Maria (mãe do Pedro) 11 91234-5678",
        "[12/11/26 10:15] Carla: 21 99876-0303",
        "Davi Reis",
        "11 97654-3210",
      ],
      campos: ["turma", "data"],
      phoneColumn: "Telefone",
    });
  });

  it("leaves for the model a line whose name carries a note set off by separators", () => {
    const read = readPastedText("Lia Costa - mãe da Bia - 21 99876-6666\nBruno Lima - (21) 99876-0202", ["nome"], {});

    expect(read).toMatchObject({
      ok: true,
      rows: [{ Nome: "Bruno Lima", Telefone: "(21) 99876-0202" }],
      linhas: ["Lia Costa - mãe da Bia - 21 99876-6666"],
    });
  });

  it("skips a header line such as 'Nome Telefone' instead of sending it to the model", () => {
    const read = readPastedText("Nome Telefone\nAna Souza 11 98765-0101", ["nome"], {});

    expect(read).toMatchObject({ ok: true, rows: [{ Nome: "Ana Souza", Telefone: "11 98765-0101" }], linhas: [] });
  });

  it("refuses text over the size limit, suggesting a Planilha", () => {
    const read = readPastedText("Ana Souza 11 98765-0101\n".repeat(2_000), CAMPOS, {});

    expect(read).toEqual({ ok: false, problema: expect.stringContaining("anexe uma Planilha") });
  });

  it("refuses more lines for the model than one request accepts, suggesting a Planilha", () => {
    const lines = Array.from({ length: 61 }, (_, i) => `Pessoa ${i} (turma 3A) 11 98765-${String(1000 + i)}`);
    const read = readPastedText(lines.join("\n"), CAMPOS, {});

    expect(read).toEqual({ ok: false, problema: expect.stringContaining("anexe uma Planilha") });
  });

  it("refuses text with nothing in it", () => {
    expect(readPastedText(" \n ", CAMPOS, {})).toEqual({ ok: false, problema: "Cole a lista de Destinatários." });
  });
});

describe("the table of a pasted list", () => {
  const read = readPastedText(
    [
      "Ana Souza 11 98765-0101",
      "João Silva 11 98765-4321, Maria (mãe do Pedro) 11 91234-5678",
      "Davi Reis",
      "11 97654-3210",
      "ligar depois",
    ].join("\n"),
    ["nome", "turma"],
    {},
  );
  if (!read.ok) throw new Error(read.problema);
  const joao = { linhas: [1], nome: "João Silva", telefone: "11987654321", campos: {} };
  const maria = { linhas: [1], nome: "Maria", telefone: "11912345678", campos: { turma: "3A" } };
  const davi = { linhas: [2, 3], nome: "Davi Reis", telefone: "11976543210", campos: {} };

  it("shows the parser's rows while the model reads, with its lines not yet unread", () => {
    const table = coladaAsTable(read, [], NO_COLADA_CORRECTIONS, ["nome", "turma"], { pending: true });

    expect(table.planilha).toEqual({
      fileName: "Lista colada",
      headers: ["Nome", "Telefone", "turma"],
      rows: [{ Nome: "Ana Souza", Telefone: "11 98765-0101", turma: "" }],
      phoneColumn: "Telefone",
      columnMapping: { nome: "Nome", turma: "turma" },
    });
    expect(table.lidasPeloAssistente).toEqual([false]);
    expect(table.naoLidas).toEqual([]);
  });

  it("adds the model's rows, marked, and shows every line nobody placed once the model is done", () => {
    const table = coladaAsTable(
      read,
      [{ destinatarios: [joao, maria, davi], naoLidas: [], telefonesFora: 0 }],
      NO_COLADA_CORRECTIONS,
      ["nome", "turma"],
      { pending: false },
    );

    expect(table.planilha.rows).toEqual([
      { Nome: "Ana Souza", Telefone: "11 98765-0101", turma: "" },
      { Nome: "João Silva", Telefone: "11987654321", turma: "" },
      { Nome: "Maria", Telefone: "11912345678", turma: "3A" },
      { Nome: "Davi Reis", Telefone: "11976543210", turma: "" },
    ]);
    expect(table.lidasPeloAssistente).toEqual([false, true, true, true]);
    expect(table.naoLidas).toEqual(["ligar depois"]);
  });

  it("replaces the rows of the lines a correction re-reads, and keeps the Operator's edits over them", () => {
    const first = { destinatarios: [joao, maria, davi], naoLidas: [4], telefonesFora: 0 };
    const davisFix = { destinatarios: [{ ...davi, nome: "Davi R." }], naoLidas: [], telefonesFora: 0 };
    let corrections = NO_COLADA_CORRECTIONS;
    const before = coladaAsTable(read, [first], corrections, ["nome", "turma"], { pending: false });
    corrections = editColadaCell(corrections, before, 2, "turma", "3B");
    corrections = editColadaCell(corrections, before, 3, "turma", "3C");

    const table = coladaAsTable(read, [first, davisFix], corrections, ["nome", "turma"], { pending: false });

    expect(table.planilha.rows.map((row) => [row.Nome, row.turma])).toEqual([
      ["Ana Souza", ""],
      ["João Silva", ""],
      ["Maria", "3B"],
      ["Davi R.", "3C"],
    ]);
    expect(table.naoLidas).toEqual(["ligar depois"]);
  });

  it("shows a line with a dropped phone as unread even when another person on it was read", () => {
    const table = coladaAsTable(
      read,
      [{ destinatarios: [maria, davi], naoLidas: [1, 4], telefonesFora: 1 }],
      NO_COLADA_CORRECTIONS,
      ["nome", "turma"],
      { pending: false },
    );

    expect(table.planilha.rows.map((row) => row.Nome)).toEqual(["Ana Souza", "Maria", "Davi Reis"]);
    expect(table.naoLidas).toEqual([
      "João Silva 11 98765-4321, Maria (mãe do Pedro) 11 91234-5678",
      "ligar depois",
    ]);
  });
});

describe("what a later turn sends of a pasted list", () => {
  const read = readPastedText(
    [
      "João Silva 11 98765-4321, Maria (mãe do Pedro) 11 91234-5678",
      "[12/11/26 10:15] Carla: 21 99876-0303",
      "Davi Reis",
      "11 97654-3210",
      "ligar depois",
    ].join("\n"),
    CAMPOS,
    {},
  );
  if (!read.ok) throw new Error(read.problema);

  it("sends the whole list on the turn that pastes it", () => {
    expect(coladaForTurn(read, "m1", "attach", "Colei uma lista")).toEqual({
      templateId: "m1",
      campos: ["turma", "data"],
      linhas: read.linhas,
      turno: "attach",
    });
  });

  it("sends only the lines a correction names, with the line beside each, under their own numbers", () => {
    expect(coladaForTurn(read, "m1", "later", "O telefone do Davi é o da linha de baixo")).toEqual({
      templateId: "m1",
      campos: ["turma", "data"],
      linhas: ["[12/11/26 10:15] Carla: 21 99876-0303", "Davi Reis", "11 97654-3210"],
      numeros: [2, 3, 4],
      turno: "later",
    });
  });

  it("finds a line by a phone the Operator writes, whatever its formatting, and ignores case and accents", () => {
    expect(coladaForTurn(read, "m1", "later", "o 976543210 é do DAVI")?.numeros).toEqual([2, 3, 4, 5]);
    expect(coladaForTurn(read, "m1", "later", "joao é o pai")?.numeros).toEqual([1, 2]);
  });

  it("sends nothing when the message names no line of the list", () => {
    expect(coladaForTurn(read, "m1", "later", "Pode mudar a data para sexta?")).toBeNull();
  });
});
