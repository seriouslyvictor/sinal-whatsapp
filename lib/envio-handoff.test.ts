import { describe, expect, it } from "vitest";

import { handoffStart } from "@/lib/envio-handoff";
import type { EnvioHandoff, HandoffPlanilha } from "@/types/envio";
import type { TemplateSummary } from "@/types/template";

function template(overrides: Partial<TemplateSummary> = {}): TemplateSummary {
  return {
    id: "reuniao",
    name: "reuniao_de_pais",
    body: "Olá, {{nome}}! Reunião de pais em {{data}} às {{horario}}.",
    variables: [
      { name: "nome", example: "Maria" },
      { name: "data", example: "15/12" },
      { name: "horario", example: "19h" },
    ],
    category: "UTILITY",
    topic: "AGENDA",
    approvalStatus: "APPROVED",
    approvalSimulated: false,
    hasImage: false,
    createdAt: "2026-09-01T00:00:00.000Z",
    updatedAt: "2026-09-01T00:00:00.000Z",
    ...overrides,
  };
}

function planilha(overrides: Partial<HandoffPlanilha> = {}): HandoffPlanilha {
  return {
    fileName: "turma-3a.xlsx",
    headers: ["Nome", "Telefone"],
    rows: [
      { Nome: "Ana", Telefone: "11987650101" },
      { Nome: "Bruno", Telefone: "11987650102" },
    ],
    phoneColumn: "Telefone",
    columnMapping: { nome: "Nome" },
    ...overrides,
  };
}

const reuniao: EnvioHandoff = {
  templateId: "reuniao",
  sharedValues: { data: "15/11", horario: "19h" },
};

describe("handoffStart", () => {
  it("lands on Planilha with the Modelo and the Shared Values set", () => {
    expect(handoffStart(reuniao, [template()])).toEqual({
      step: 2,
      templateId: "reuniao",
      sharedValues: { data: "15/11", horario: "19h" },
      planilha: null,
      notice: null,
    });
  });

  it("lands on Confira when it also carries a complete Planilha and matching", () => {
    const start = handoffStart({ ...reuniao, planilha: planilha() }, [template()]);
    expect(start.step).toBe(3);
    expect(start.notice).toBeNull();
    expect(start.planilha).toEqual({ ...planilha(), sharedValues: { data: "15/11", horario: "19h" } });
  });

  it("lands on Modelo, with nothing chosen, when the Modelo was archived", () => {
    expect(handoffStart({ ...reuniao, planilha: planilha() }, [template({ id: "outro" })])).toEqual({
      step: 1,
      templateId: null,
      sharedValues: {},
      planilha: null,
      notice: "O Modelo de mensagem sugerido foi arquivado. Escolha outro Modelo para continuar.",
    });
  });

  it("lands on Modelo, with nothing chosen, when the Modelo is not approved", () => {
    const start = handoffStart(reuniao, [template({ approvalStatus: "PENDING" })]);
    expect(start).toMatchObject({ step: 1, templateId: null, planilha: null });
    expect(start.notice).toBe(
      "O Modelo de mensagem sugerido (Reunião de pais) ainda não foi aprovado. Escolha outro Modelo para continuar.",
    );
  });

  it("drops a Shared Value whose Campo the Modelo lacks and stays on Planilha, even with a complete Planilha", () => {
    const start = handoffStart(
      { templateId: "reuniao", sharedValues: { data: "15/11", horario: "19h", sala: "Auditório" }, planilha: planilha() },
      [template()],
    );
    expect(start.step).toBe(2);
    expect(start.sharedValues).toEqual({ data: "15/11", horario: "19h" });
    expect(start.planilha?.sharedValues).toEqual({ data: "15/11", horario: "19h" });
    expect(start.notice).toBe(
      "O Modelo de mensagem não tem o Campo sala, então o valor sugerido para ele foi retirado. Confira os Campos.",
    );
  });

  it("stays on Planilha, with the Planilha loaded, when a Campo has neither a column nor a Shared Value", () => {
    const start = handoffStart(
      { templateId: "reuniao", sharedValues: { data: "15/11" }, planilha: planilha() },
      [template()],
    );
    expect(start.step).toBe(2);
    expect(start.planilha?.rows).toHaveLength(2);
    expect(start.notice).toBe(
      "O Campo horario não tem coluna da Planilha nem Mesmo valor para todos. Escolha como preenchê-lo.",
    );
  });

  it("stays on Planilha, keeping the value to fix, when a Shared Value breaks the rules", () => {
    const start = handoffStart(
      { templateId: "reuniao", sharedValues: { data: "15/11\n16/11", horario: "19h" }, planilha: planilha() },
      [template()],
    );
    expect(start.step).toBe(2);
    expect(start.planilha?.sharedValues.data).toBe("15/11\n16/11");
    expect(start.notice).toBe("Campo data: Escreva em uma linha só, sem quebra de linha.");
  });

  it("lands on Planilha without a notice when a Campo's Shared Value is still blank and no Planilha came", () => {
    const start = handoffStart({ templateId: "reuniao", sharedValues: { data: "", horario: "19h" } }, [template()]);
    expect(start).toMatchObject({ step: 2, sharedValues: { data: "", horario: "19h" }, notice: null });
  });

  it("stays on Planilha, saying why, when the handed-off Planilha has no phone column", () => {
    const start = handoffStart({ ...reuniao, planilha: planilha({ phoneColumn: "" }) }, [template()]);
    expect(start.step).toBe(2);
    expect(start.planilha).not.toBeNull();
    expect(start.notice).toBe("Não encontramos a coluna do telefone na Planilha sugerida. Escolha qual é.");
  });

  it("stays on Planilha, saying why, when the handed-off Planilha has no rows", () => {
    const start = handoffStart({ ...reuniao, planilha: planilha({ rows: [] }) }, [template()]);
    expect(start.step).toBe(2);
    expect(start.notice).toBe("A Planilha sugerida não tem Destinatários. Traga outra Planilha.");
  });

  it("stays on Planilha, saying why, when a Planilha came but a Shared Value is still blank", () => {
    const start = handoffStart(
      { templateId: "reuniao", sharedValues: { data: "", horario: "19h" }, planilha: planilha() },
      [template()],
    );
    expect(start.step).toBe(2);
    expect(start.notice).toBe("Escreva o valor do Campo data.");
  });

  it("lands on Modelo instead of crashing when the handoff is malformed", () => {
    const malformed = [
      { templateId: "reuniao" },
      { templateId: "reuniao", sharedValues: { data: 15 } },
      { templateId: "reuniao", sharedValues: {}, planilha: { headers: "Nome", rows: null } },
      null,
    ] as unknown as EnvioHandoff[];
    for (const handoff of malformed) {
      expect(handoffStart(handoff, [template()])).toEqual({
        step: 1,
        templateId: null,
        sharedValues: {},
        planilha: null,
        notice: "Não foi possível usar o envio sugerido. Escolha o Modelo de mensagem para continuar.",
      });
    }
  });
});
