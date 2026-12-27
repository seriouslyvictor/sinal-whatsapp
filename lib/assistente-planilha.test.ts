import { describe, expect, it } from "vitest";

import type { ColumnMatching } from "@/lib/assistant-planilha-tools";
import {
  acceptedMatchings,
  applyColumnMatching,
  editCell,
  maskSampleCell,
  matchingGaps,
  NO_CORRECTIONS,
  NO_EDITS,
  planilhaForModel,
  planilhaForTurn,
  planilhaHandoff,
  planilhaAsEdited,
  planilhaStatus,
  readPlanilha,
} from "@/lib/assistente-planilha";

const ROWS = [
  { "Nome do aluno": "Ana Souza", Celular: "(11) 98765-4321", Turma: "3A" },
  { "Nome do aluno": "Bruno Lima", Celular: "21 99876-5400", Turma: "3B" },
];
const HEADERS = ["Nome do aluno", "Celular", "Turma"];

describe("a Planilha read in the chat", () => {
  it("finds the phone column and matches the Campos it can by name, with no model", () => {
    const planilha = readPlanilha("turma.xlsx", HEADERS, ROWS, ["nome", "turma"]);

    expect(planilha).toEqual({
      fileName: "turma.xlsx",
      headers: HEADERS,
      rows: ROWS,
      phoneColumn: "Celular",
      columnMapping: { nome: "Nome do aluno", turma: "Turma" },
    });
    expect(matchingGaps(planilha, ["nome", "turma"], {})).toEqual({ campos: [], phone: false });
  });

  it("leaves the Campos no header names as gaps for the model", () => {
    const planilha = readPlanilha("turma.xlsx", HEADERS, ROWS, ["responsavel", "turma"]);

    expect(matchingGaps(planilha, ["responsavel", "turma"], {})).toEqual({ campos: ["responsavel"], phone: false });
  });

  it("does not count a Campo on Mesmo valor para todos as a gap", () => {
    const planilha = readPlanilha("turma.xlsx", HEADERS, ROWS, ["nome", "data"]);

    expect(matchingGaps(planilha, ["nome", "data"], { data: "15/11" })).toEqual({ campos: [], phone: false });
  });

  it("counts a missing phone column as a gap", () => {
    const rows = [{ Nome: "Ana", Contato: "ana@escola.br" }];
    const planilha = readPlanilha("turma.xlsx", ["Nome", "Contato"], rows, ["nome"]);

    expect(planilha.phoneColumn).toBe("");
    expect(matchingGaps(planilha, ["nome"], {})).toEqual({ campos: [], phone: true });
  });
});

describe("the model's matching and the Operator's edits", () => {
  const planilha = readPlanilha("turma.xlsx", HEADERS, ROWS, ["responsavel", "turma"]);

  it("fills the gaps with the model's matching", () => {
    const next = applyColumnMatching(
      planilha,
      { colunaTelefone: "", campos: { responsavel: "Nome do aluno" } },
      NO_EDITS,
    );
    expect(next.columnMapping).toEqual({ responsavel: "Nome do aluno", turma: "Turma" });
    expect(next.phoneColumn).toBe("Celular");
  });

  it("changes the phone column when the model names one", () => {
    const next = applyColumnMatching(planilha, { colunaTelefone: "Turma", campos: {} }, NO_EDITS);
    expect(next.phoneColumn).toBe("Turma");
  });

  it("never overrides what the Operator set in the table", () => {
    const next = applyColumnMatching(
      planilha,
      { colunaTelefone: "Turma", campos: { turma: "Nome do aluno", responsavel: "Nome do aluno" } },
      { phone: true, campos: ["turma"] },
    );
    expect(next.phoneColumn).toBe("Celular");
    expect(next.columnMapping).toEqual({ turma: "Turma", responsavel: "Nome do aluno" });
  });

  it("ignores a header the Planilha does not have, should one ever get through", () => {
    const next = applyColumnMatching(planilha, { colunaTelefone: "Zap", campos: { responsavel: "Mãe" } }, NO_EDITS);
    expect(next).toEqual(planilha);
  });

  it("edits one cell and leaves the rest exactly as read", () => {
    const next = editCell(planilha, 1, "Celular", "21 99876-5401");
    expect(next.rows[1]).toEqual({ ...ROWS[1], Celular: "21 99876-5401" });
    expect(next.rows[0]).toBe(ROWS[0]);
  });

  it("reads each accepted matching out of a reply, with its call id, and skips a refused one", () => {
    const reply = {
      parts: [
        { type: "tool-set_column_matching", toolCallId: "c1", state: "output-available", output: { ok: false, problema: "x" } },
        {
          type: "tool-set_column_matching",
          toolCallId: "c2",
          state: "output-available",
          output: { ok: true, combinacao: { colunaTelefone: "", campos: { turma: "Turma" } } },
        },
        { type: "tool-set_column_matching", toolCallId: "c3", state: "input-available" },
      ],
    };
    expect(acceptedMatchings(reply)).toEqual([
      { toolCallId: "c2", combinacao: { colunaTelefone: "", campos: { turma: "Turma" } } },
    ]);
  });
});

describe("the table as the chat shows it", () => {
  const read = readPlanilha("turma.xlsx", HEADERS, ROWS, ["responsavel", "turma"]);
  const fromModel: ColumnMatching[] = [
    { colunaTelefone: "", campos: { responsavel: "Nome do aluno" } },
    { colunaTelefone: "Turma", campos: { turma: "Nome do aluno" } },
  ];

  it("is the Planilha as read with every model matching applied in order", () => {
    const shown = planilhaAsEdited(read, fromModel, NO_CORRECTIONS);
    expect(shown.phoneColumn).toBe("Turma");
    expect(shown.columnMapping).toEqual({ responsavel: "Nome do aluno", turma: "Nome do aluno" });
  });

  it("keeps the Operator's corrections over any model matching, before or after it", () => {
    const shown = planilhaAsEdited(read, fromModel, {
      phoneColumn: "Celular",
      columnMapping: { turma: "Turma" },
      cells: { 1: { Celular: "21998760202" } },
    });
    expect(shown.phoneColumn).toBe("Celular");
    expect(shown.columnMapping).toEqual({ responsavel: "Nome do aluno", turma: "Turma" });
    expect(shown.rows[1]).toEqual({ ...ROWS[1], Celular: "21998760202" });
    expect(shown.rows[0]).toEqual(ROWS[0]);
  });

  it("lets the Operator clear a Campo's column, and the model does not refill it", () => {
    const shown = planilhaAsEdited(read, fromModel, { ...NO_CORRECTIONS, columnMapping: { responsavel: "" } });
    expect(shown.columnMapping).toEqual({ turma: "Nome do aluno" });
  });
});

describe("what the table tells the Operator before Confira", () => {
  it("is ready when the phone column and every Campo are set, and counts the phones Confira will refuse", () => {
    const rows = [
      { "Nome do aluno": "Ana", Celular: "11987650101", Turma: "3A" },
      { "Nome do aluno": "Bruno", Celular: "(21) 99876-0202", Turma: "3B" },
      { "Nome do aluno": "Caio", Celular: "9876-5432", Turma: "3A" },
    ];
    const planilha = readPlanilha("turma.xlsx", HEADERS, rows, ["nome", "turma"]);

    expect(planilhaStatus(planilha, ["nome", "turma", "data"], { data: "15/11" })).toEqual({
      unmatched: [],
      phoneMissing: false,
      invalidPhones: 1,
      ready: true,
    });
  });

  it("is not ready while a Campo has no column or the phone column is not set", () => {
    const planilha = { ...readPlanilha("turma.xlsx", HEADERS, ROWS, ["turma"]), phoneColumn: "" };

    expect(planilhaStatus(planilha, ["nome", "turma"], {})).toEqual({
      unmatched: ["nome"],
      phoneMissing: true,
      invalidPhones: 0,
      ready: false,
    });
  });
});

describe("the handoff from the chat", () => {
  it("opens Novo envio with the Modelo, the Shared Values and the Planilha as edited in the chat", () => {
    const planilha = editCell(readPlanilha("turma.xlsx", HEADERS, ROWS, ["nome"]), 0, "Nome do aluno", "Ana S.");

    expect(planilhaHandoff("tpl-1", { data: " 15/11 ", horario: "" }, planilha)).toEqual({
      templateId: "tpl-1",
      sharedValues: { data: "15/11" },
      planilha,
    });
  });
});

describe("what each turn sends of a Planilha", () => {
  const campos = ["nome", "turma"];

  it("sends nothing on the attach turn of a fully matched Planilha: there is no model call", () => {
    const planilha = readPlanilha("turma.xlsx", HEADERS, ROWS, campos);
    expect(planilhaForTurn(planilha, "tpl-1", campos, {}, "attach")).toBeNull();
  });

  it("sends the headers and masked sample rows only on the attach turn that leaves a gap", () => {
    const planilha = readPlanilha("turma.xlsx", HEADERS, ROWS, ["responsavel"]);
    const context = planilhaForTurn(planilha, "tpl-1", ["responsavel"], {}, "attach");
    expect(context?.missing).toEqual(["responsavel"]);
    expect(context?.sampleRows).toHaveLength(2);
  });

  it("never sends sample rows on a later turn, only the headers and the matching, so a chat correction can name a column", () => {
    const planilha = readPlanilha("turma.xlsx", HEADERS, ROWS, campos);
    const context = planilhaForTurn(planilha, "tpl-1", campos, {}, "later");
    expect(context).toEqual({
      templateId: "tpl-1",
      headers: HEADERS,
      sampleRows: [],
      phoneColumn: "Celular",
      columnMapping: { nome: "Nome do aluno", turma: "Turma" },
      missing: [],
    });
    expect(JSON.stringify(context)).not.toContain("Ana");
  });
});

describe("what the model sees of a Planilha", () => {
  const rows = [
    { "Nome do aluno": "Ana Souza", Celular: "(11) 98765-4321", Obs: "mãe: 11 91234-5678" },
    { "Nome do aluno": "Bruno Lima", Celular: "5521998765400", Obs: "" },
    { "Nome do aluno": "Caio Reis", Celular: "11 97777-1111", Obs: "turma 3A" },
    { "Nome do aluno": "Dora Melo", Celular: "11 96666-2222", Obs: "" },
  ];
  const planilha = readPlanilha("turma.xlsx", ["Nome do aluno", "Celular", "Obs"], rows, ["nome", "responsavel"]);

  it("is the headers, the matching and about three sample rows, never the whole Planilha", () => {
    const context = planilhaForModel(planilha, "tpl-1", { campos: ["responsavel"], phone: false });

    expect(context.templateId).toBe("tpl-1");
    expect(context.headers).toEqual(["Nome do aluno", "Celular", "Obs"]);
    expect(context.phoneColumn).toBe("Celular");
    expect(context.columnMapping).toEqual({ nome: "Nome do aluno" });
    expect(context.missing).toEqual(["responsavel"]);
    expect(context.sampleRows).toHaveLength(3);
    expect(JSON.stringify(context)).not.toContain("Dora");
  });

  it("masks the digits of every phone-looking cell, keeping only enough to tell it is a phone", () => {
    const context = planilhaForModel(planilha, "tpl-1", { campos: ["responsavel"], phone: false });

    expect(context.sampleRows[0]).toEqual(["Ana Souza", "(11) 9XXXX-XXXX", "mãe: 11 9XXXX-XXXX"]);
    expect(context.sampleRows[1]).toEqual(["Bruno Lima", "552XXXXXXXXXX", ""]);
    expect(context.sampleRows[2]).toEqual(["Caio Reis", "11 9XXXX-XXXX", "turma 3A"]);
  });

  it("masks the phone column even where a cell does not look like a phone", () => {
    expect(maskSampleCell("1234", true)).toBe("123X");
    expect(maskSampleCell("1234", false)).toBe("1234");
  });

  it("masks idempotently, so the server can mask again whatever the browser sent", () => {
    expect(maskSampleCell("(11) 9XXXX-XXXX", true)).toBe("(11) 9XXXX-XXXX");
    expect(maskSampleCell("ligar 11 98765-4321 ou 11 91234-0000", false)).toBe("ligar 11 9XXXX-XXXX ou 11 9XXXX-XXXX");
  });
});
