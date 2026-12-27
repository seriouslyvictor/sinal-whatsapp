import { describe, expect, it, vi } from "vitest";

import { prepareSend } from "@/lib/prepare-send";
import { createSendPreparation, type SendPreparationDependencies } from "@/lib/send-preparation";

const template = { body: "Olá, {{nome}}! Sua aula é em {{data}}." };
const roomy = { perCampaign: 60, remainingToday: 200 };

function prepare(
  rows: Record<string, string>[],
  overrides: Partial<Parameters<typeof prepareSend>[0]> = {},
) {
  return prepareSend({
    template,
    rows,
    phoneColumn: "Telefone",
    columnMapping: { nome: "Nome", data: "Data" },
    blockedPhones: new Set(),
    sendingCap: roomy,
    ...overrides,
  });
}

const row = (n: number, overrides: Record<string, string> = {}) => ({
  Telefone: `1198765${String(4000 + n)}`,
  Nome: `Aluno ${n}`,
  Data: "12/10",
  ...overrides,
});

describe("prepareSend", () => {
  it("renders each ready Recipient's text from its mapped columns", () => {
    const result = prepare([row(1)]);

    expect(result.ready).toEqual([
      {
        rowIndex: 0,
        phone: "5511987654001",
        values: { nome: "Aluno 1", data: "12/10" },
        renderedText: "Olá, Aluno 1! Sua aula é em 12/10.",
      },
    ]);
    expect(result.counts).toEqual({ total: 1, ready: 1, problems: 0 });
  });

  it("fills a Campo with a Shared Value for every Recipient, with no Planilha column", () => {
    const result = prepare([row(1, { Data: "" }), row(2)], {
      columnMapping: { nome: "Nome" },
      sharedValues: { data: "15/12 às 19h" },
    });

    expect(result.problems).toEqual([]);
    expect(result.ready.map((r) => r.renderedText)).toEqual([
      "Olá, Aluno 1! Sua aula é em 15/12 às 19h.",
      "Olá, Aluno 2! Sua aula é em 15/12 às 19h.",
    ]);
    expect(result.ready[0].values).toEqual({ nome: "Aluno 1", data: "15/12 às 19h" });
  });

  it("prefers a Campo's Shared Value over a column still mapped to it", () => {
    const result = prepare([row(1)], { sharedValues: { data: "sexta" } });

    expect(result.ready[0].renderedText).toBe("Olá, Aluno 1! Sua aula é em sexta.");
  });

  it("treats a blank Shared Value as no value", () => {
    const result = prepare([row(1)], { columnMapping: { nome: "Nome" }, sharedValues: { data: "  " } });

    expect(result.problems.map((p) => p.missingVariables)).toEqual([["data"]]);
  });

  it("previews the first three ready Recipients, skipping problem rows", () => {
    const result = prepare([row(1, { Telefone: "abc" }), row(2), row(3), row(4), row(5)]);

    expect(result.previews.map((p) => p.rowIndex)).toEqual([1, 2, 3]);
    expect(result.ready).toHaveLength(4);
  });

  it("flags an invalid phone", () => {
    const [problem] = prepare([row(1, { Telefone: "123" })]).problems;

    expect(problem).toMatchObject({
      rowIndex: 0,
      rawPhone: "123",
      reason: "INVALID_PHONE",
      message: "Telefone inválido: faltam dígitos",
    });
  });

  it("collapses a repeated number into its first row, however it is written", () => {
    const result = prepare([
      row(1, { Telefone: "(11) 98765-4001" }),
      row(2, { Telefone: "5511987654001" }),
    ]);

    expect(result.ready.map((r) => r.rowIndex)).toEqual([0]);
    expect(result.problems).toEqual([
      expect.objectContaining({
        rowIndex: 1,
        reason: "DUPLICATE",
        message: "Número repetido na planilha, a mensagem vai uma vez só",
      }),
    ]);
  });

  it("flags a blocked number", () => {
    const result = prepare([row(1)], { blockedPhones: new Set(["5511987654001"]) });

    expect(result.problems).toEqual([
      expect.objectContaining({
        reason: "BLOCKLISTED",
        message: "Está na lista Não enviar para",
      }),
    ]);
    expect(result.ready).toEqual([]);
  });

  it("names every Campo with no value, empty or unmapped", () => {
    const result = prepare([row(1, { Nome: "  " })], { columnMapping: { nome: "Nome" } });

    expect(result.problems).toEqual([
      expect.objectContaining({
        reason: "MISSING_VARIABLE_VALUE",
        missingVariables: ["nome", "data"],
        message: "Falta preencher: nome, data",
      }),
    ]);
  });

  it("flags ready rows beyond the per-envio cap, in row order", () => {
    const result = prepare([row(1), row(2), row(3)], {
      sendingCap: { perCampaign: 2, remainingToday: 200 },
    });

    expect(result.ready.map((r) => r.rowIndex)).toEqual([0, 1]);
    expect(result.problems).toEqual([
      expect.objectContaining({
        rowIndex: 2,
        reason: "OVER_SENDING_CAP",
        message: "Passa do Limite de envio (2 por envio)",
      }),
    ]);
  });

  it("uses the smaller daily budget when it binds", () => {
    const result = prepare([row(1), row(2)], {
      sendingCap: { perCampaign: 60, remainingToday: 1 },
    });

    expect(result.ready).toHaveLength(1);
    expect(result.problems[0].message).toBe("Passa do Limite de envio (restam 1 hoje)");
  });

  it("does not count problem rows against the cap", () => {
    const result = prepare([row(1, { Telefone: "x" }), row(2), row(3)], {
      sendingCap: { perCampaign: 2, remainingToday: 200 },
    });

    expect(result.ready.map((r) => r.rowIndex)).toEqual([1, 2]);
  });

  it("reports problems in row order with the cap it checked against", () => {
    const result = prepare([row(1, { Telefone: "x" }), row(2), row(3, { Telefone: "y" })]);

    expect(result.problems.map((p) => p.rowIndex)).toEqual([0, 2]);
    expect(result.sendingCap).toEqual(roomy);
    expect(result.counts).toEqual({ total: 3, ready: 1, problems: 2 });
  });

  it("tolerates padded Campo tokens and repeated Campos", () => {
    const result = prepare([row(1)], {
      template: { body: "Oi {{nome}}, {{ nome }}! Aula: {{data}}." },
    });

    expect(result.ready[0].renderedText).toBe("Oi Aluno 1, Aluno 1! Aula: 12/10.");
  });

  it("keeps a later row for a number whose first row could not be sent", () => {
    const result = prepare([row(1, { Nome: "" }), row(1)]);

    expect(result.ready.map((r) => r.rowIndex)).toEqual([1]);
    expect(result.problems.map((p) => p.reason)).toEqual(["MISSING_VARIABLE_VALUE"]);
  });
});

describe("createSendPreparation", () => {
  it("selects only approvalStatus and body from Template so imageData is never fetched", async () => {
    const findFirst = vi.fn(async () => ({
      approvalStatus: "PENDING",
      body: template.body,
    }));
    const database = {
      template: { findFirst },
      blocklist: { findMany: vi.fn(async () => []) },
      message: { count: vi.fn(async () => 0) },
      senderNumber: { findFirst: vi.fn(async () => null) },
      warmUp: { findUnique: vi.fn(async () => null) },
    } as unknown as SendPreparationDependencies["database"];

    const preparer = createSendPreparation({
      database,
      caps: { perCampaign: 60, perDay: 200 },
    });

    await expect(
      preparer.prepare({
        templateId: "tpl-image-1",
        rows: [row(1)],
        phoneColumn: "Telefone",
        columnMapping: { nome: "Nome", data: "Data" },
      }),
    ).rejects.toMatchObject({ code: "template_not_approved" });

    expect(findFirst).toHaveBeenCalledWith({
      where: { id: "tpl-image-1", archivedAt: null },
      select: { approvalStatus: true, body: true },
    });
  });
});
