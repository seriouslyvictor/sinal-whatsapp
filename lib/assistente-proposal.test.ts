import { describe, expect, it } from "vitest";

import { proposalProblems, proposalSharedValues, type ProposalState } from "@/lib/assistente-proposal";

const state: ProposalState = {
  nome: "reuniao_de_pais",
  assunto: "EVENTOS",
  texto: "Olá, {{nome}}! A reunião é em {{data}} às {{horario}}.",
  exemplos: { nome: "Maria", data: "15/12", horario: "19h" },
  valores: { data: "15/11", horario: "19h" },
};

describe("proposalProblems", () => {
  it("has nothing to say about a proposal the Modelos screen would save", () => {
    expect(proposalProblems(state, [])).toEqual([]);
  });

  it("catches an invalid Campo typed on the card the way the Modelos screen does", () => {
    const problems = proposalProblems({ ...state, texto: "Olá, {{Nome Completo}}! Reunião em {{data}} às {{horario}}." }, []);
    expect(problems).toContainEqual(
      expect.objectContaining({ field: "body", code: "variable_name_invalid", variable: "Nome Completo" }),
    );
  });

  it("asks for an example for a Campo the Operator added to the text", () => {
    const problems = proposalProblems({ ...state, texto: `${state.texto.slice(0, -1)}, no {{local}}.` }, []);
    expect(problems).toContainEqual(expect.objectContaining({ field: "variables", code: "example_blank", variable: "local" }));
  });

  it("reports a name an active Modelo already has, on the name", () => {
    expect(proposalProblems(state, ["outro_modelo", "reuniao_de_pais"])).toEqual([
      { field: "name", code: "name_taken", message: "Já existe um modelo com esse nome. Escolha outro nome." },
    ]);
  });

  it("refuses a Mesmo valor para todos that breaks the Shared Value rules, on its Campo", () => {
    expect(proposalProblems({ ...state, valores: { data: "15/11\n16/11" } }, [])).toEqual([
      {
        field: "variables",
        variable: "data",
        code: "shared_value",
        message: "Escreva em uma linha só, sem quebra de linha.",
      },
    ]);
  });
});

describe("proposalSharedValues", () => {
  it("keeps only filled values for Campos still in the text, trimmed", () => {
    expect(
      proposalSharedValues({
        ...state,
        texto: "Olá, {{nome}}! A reunião é em {{data}}.",
        valores: { data: " 15/11 ", horario: "19h", nome: "" },
      }),
    ).toEqual({ data: "15/11" });
  });
});
