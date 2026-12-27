import { describe, expect, it } from "vitest";

import { matchColumnsToCampos } from "@/lib/column-matching";

describe("matchColumnsToCampos", () => {
  it("matches a Campo to the header with the same name", () => {
    expect(matchColumnsToCampos(["nome", "data"], ["Telefone", "nome", "data"])).toEqual({
      nome: "nome",
      data: "data",
    });
  });

  it("ignores case, accents, spaces, hyphens and underscores", () => {
    const mapping = matchColumnsToCampos(
      ["data_aula", "nome_aluno", "horario"],
      ["Data Aula", "Nome-Aluno", "HORÁRIO"],
    );
    expect(mapping).toEqual({
      data_aula: "Data Aula",
      nome_aluno: "Nome-Aluno",
      horario: "HORÁRIO",
    });
  });

  it("falls back to a header that contains all the Campo's words", () => {
    expect(matchColumnsToCampos(["data_aula"], ["Nome", "Data da aula"])).toEqual({
      data_aula: "Data da aula",
    });
  });

  it("prefers an exact match over a containing one", () => {
    expect(matchColumnsToCampos(["nome"], ["Nome do aluno", "Nome"])).toEqual({ nome: "Nome" });
  });

  it("picks the closest containing header when several qualify", () => {
    expect(matchColumnsToCampos(["data"], ["Data da matrícula e da aula", "Data da aula"])).toEqual({
      data: "Data da aula",
    });
  });

  it("leaves unmatched Campos out of the mapping", () => {
    expect(matchColumnsToCampos(["nome", "sala"], ["Nome", "Telefone"])).toEqual({ nome: "Nome" });
  });

  it("uses each header for at most one Campo", () => {
    expect(matchColumnsToCampos(["aula", "data_aula"], ["Data da aula"])).toEqual({
      data_aula: "Data da aula",
    });
  });

  it("does not match on a partial word", () => {
    expect(matchColumnsToCampos(["nome"], ["Sobrenomes"])).toEqual({});
  });
});
