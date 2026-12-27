import { describe, expect, it } from "vitest";

import {
  approvalBadge,
  excludeConsequence,
  excludedMessage,
  splitBodySegments,
  syncVariables,
  templateTitle,
  renderPreview,
} from "./template-view";

describe("templateTitle", () => {
  it("turns a raw name into a readable title", () => {
    expect(templateTitle("lembrete_horario")).toBe("Lembrete horário");
    expect(templateTitle("aviso_geral")).toBe("Aviso geral");
  });
  it("puts the accents back on the words that need them", () => {
    expect(templateTitle("mudanca_horario")).toBe("Mudança horário");
    expect(templateTitle("mudanca_de_horario")).toBe("Mudança de horário");
    expect(templateTitle("atualizacao_cadastro")).toBe("Atualização cadastro");
  });
  it("falls back to the raw text when there is nothing to prettify", () => {
    expect(templateTitle("")).toBe("");
    expect(templateTitle("___")).toBe("___");
  });
});

describe("splitBodySegments", () => {
  it("separates text from Campos in order", () => {
    expect(splitBodySegments("Olá {{nome}}, aula {{data}}.")).toEqual([
      { type: "text", value: "Olá " },
      { type: "campo", value: "nome" },
      { type: "text", value: ", aula " },
      { type: "campo", value: "data" },
      { type: "text", value: "." },
    ]);
  });
  it("returns a single text segment when there are no Campos", () => {
    expect(splitBodySegments("Sem campos")).toEqual([{ type: "text", value: "Sem campos" }]);
  });
  it("keeps malformed braces as plain text", () => {
    expect(splitBodySegments("a {{ b")).toEqual([{ type: "text", value: "a {{ b" }]);
  });
  it("returns nothing for an empty body", () => {
    expect(splitBodySegments("")).toEqual([]);
  });
});

describe("syncVariables", () => {
  it("creates empty rows for new Campos, in body order", () => {
    expect(syncVariables("Olá {{nome}} e {{data}}", [])).toEqual([
      { name: "nome", example: "" },
      { name: "data", example: "" },
    ]);
  });
  it("preserves examples already typed and drops Campos that left the body", () => {
    const current = [
      { name: "nome", example: "Maria" },
      { name: "antigo", example: "x" },
    ];
    expect(syncVariables("Olá {{nome}} às {{hora}}", current)).toEqual([
      { name: "nome", example: "Maria" },
      { name: "hora", example: "" },
    ]);
  });
});

describe("renderPreview", () => {
  it("fills Campos with examples and leaves blank ones visible", () => {
    const vars = [
      { name: "nome", example: "Maria" },
      { name: "data", example: "" },
    ];
    expect(renderPreview("Olá {{nome}}, dia {{data}}.", vars)).toBe("Olá Maria, dia {{data}}.");
  });
});

describe("approvalBadge", () => {
  it("labels simulated approval as a test", () => {
    expect(approvalBadge("APPROVED", true)).toEqual({
      label: "Aprovado (teste)",
      tone: "success",
      simulated: true,
    });
  });
  it("labels the other states in Portuguese", () => {
    expect(approvalBadge("APPROVED", false).label).toBe("Aprovado");
    expect(approvalBadge("PENDING", false)).toMatchObject({ label: "Em análise", tone: "warning" });
    expect(approvalBadge("REJECTED", false)).toMatchObject({ label: "Recusado", tone: "danger" });
  });
});

describe("excluding a Modelo", () => {
  it("warns, naming the Modelo, that past Envios keep their history", () => {
    expect(excludeConsequence("lembrete_horario")).toBe(
      "O modelo Lembrete horário sai da lista e não poderá ser usado em novos envios. Os envios já feitos com ele continuam no histórico."
    );
  });
  it("confirms a Modelo no Envio used as deleted", () => {
    expect(excludedMessage("deleted")).toBe("Modelo excluído.");
  });
  it("confirms a used Modelo as excluded while its Envios keep it", () => {
    expect(excludedMessage("archived")).toBe("Modelo excluído. Os envios que já o usaram continuam no histórico.");
  });
});
