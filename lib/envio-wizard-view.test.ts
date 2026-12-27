import { describe, expect, it } from "vitest";

import {
  campoNames,
  canAdvanceFromMensagem,
  confiraPreviews,
  defaultEnvioName,
  discardDescription,
  ENVIO_NAME_MAX_LENGTH,
  mensagemBlocker,
  nameColumnOf,
  remainingAfterSend,
  sendLabel,
  canAdvanceFromPlanilha,
  isSelectableTemplate,
  saveBlocker,
  setCampoColumn,
  setCampoSharedValue,
  sharedValueMessage,
  spreadsheetLine,
  summarizePreparation,
  unmatchedCampoMessage,
  unmatchedCampos,
} from "@/lib/envio-wizard-view";
import { SHARED_VALUE_MAX_LENGTH } from "@/lib/shared-value";
import type { TemplateSummary } from "@/types/template";

function template(overrides: Partial<TemplateSummary> = {}): TemplateSummary {
  return {
    id: "t1",
    name: "lembrete_horario",
    body: "Olá {{nome}}, sua aula é {{data}}.",
    variables: [
      { name: "nome", example: "Ana" },
      { name: "data", example: "segunda" },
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

describe("summarizePreparation", () => {
  it("uses plural for several ready and problems", () => {
    expect(summarizePreparation({ ready: 32, problems: 2 })).toBe("32 prontos, 2 com problema");
  });
  it("uses singular for one ready", () => {
    expect(summarizePreparation({ ready: 1, problems: 2 })).toBe("1 pronto, 2 com problema");
  });
  it("says nenhum when a count is zero", () => {
    expect(summarizePreparation({ ready: 0, problems: 3 })).toBe("Nenhum pronto, 3 com problema");
    expect(summarizePreparation({ ready: 5, problems: 0 })).toBe("5 prontos, nenhum com problema");
  });
});

describe("isSelectableTemplate", () => {
  it("only allows approved Modelos", () => {
    expect(isSelectableTemplate(template())).toBe(true);
    expect(isSelectableTemplate(template({ approvalStatus: "PENDING" }))).toBe(false);
    expect(isSelectableTemplate(template({ approvalStatus: "REJECTED" }))).toBe(false);
  });
});

describe("campoNames", () => {
  it("lists the Campos of a Modelo in order", () => {
    expect(campoNames(template())).toEqual(["nome", "data"]);
  });
});

describe("unmatchedCampos", () => {
  const headers = ["Nome", "Telefone"];
  it("flags Campos with no column", () => {
    expect(unmatchedCampos(["nome", "data"], { nome: "Nome" }, headers)).toEqual(["data"]);
  });
  it("flags Campos mapped to an empty or unknown column", () => {
    expect(unmatchedCampos(["nome", "data"], { nome: "", data: "Sumiu" }, headers)).toEqual([
      "nome",
      "data",
    ]);
  });
  it("returns nothing when all are matched", () => {
    expect(unmatchedCampos(["nome"], { nome: "Nome" }, headers)).toEqual([]);
  });
});

describe("unmatchedCampos with Shared Values", () => {
  const headers = ["Nome", "Telefone"];
  it("counts a Campo with a Shared Value as filled, with no column", () => {
    expect(unmatchedCampos(["nome", "data"], { nome: "Nome" }, headers, { data: "15/12" })).toEqual([]);
  });
  it("flags a Campo set to Mesmo valor para todos but left blank, even with a column mapped", () => {
    expect(unmatchedCampos(["nome", "data"], { nome: "Nome", data: "Nome" }, headers, { data: "  " })).toEqual(["data"]);
  });
  it("flags a Campo whose Shared Value is refused", () => {
    expect(unmatchedCampos(["data"], {}, headers, { data: "15/12\n19h" })).toEqual(["data"]);
    expect(unmatchedCampos(["data"], {}, headers, { data: "a".repeat(SHARED_VALUE_MAX_LENGTH + 1) })).toEqual(["data"]);
  });
});

describe("sharedValueMessage", () => {
  it("asks for a value when it is blank", () => {
    expect(sharedValueMessage("data", " ")).toBe("Escreva o valor do Campo data");
  });
  it("says why a value is refused", () => {
    expect(sharedValueMessage("data", "15/12\n19h")).toBe("Escreva em uma linha só, sem quebra de linha");
  });
  it("is null for a good value", () => {
    expect(sharedValueMessage("data", "15/12")).toBeNull();
  });
});

describe("setCampoSharedValue", () => {
  it("sets a Campo's Shared Value without mutating", () => {
    const before = { data: "15/12" };
    expect(setCampoSharedValue(before, "horario", "19h")).toEqual({ data: "15/12", horario: "19h" });
    expect(before).toEqual({ data: "15/12" });
  });
  it("keeps a blank value, so the Campo stays on Mesmo valor para todos", () => {
    expect(setCampoSharedValue({}, "data", "")).toEqual({ data: "" });
  });
  it("removes the Campo when it goes back to a column", () => {
    expect(setCampoSharedValue({ data: "15/12" }, "data", null)).toEqual({});
  });
});

describe("unmatchedCampoMessage", () => {
  it("names the Campo", () => {
    expect(unmatchedCampoMessage("nome")).toBe("Nenhuma coluna para o Campo nome");
  });
});

describe("setCampoColumn", () => {
  it("sets a column without mutating", () => {
    const before = { nome: "Nome" };
    const after = setCampoColumn(before, "data", "Data");
    expect(after).toEqual({ nome: "Nome", data: "Data" });
    expect(before).toEqual({ nome: "Nome" });
  });
  it("removes the Campo when the column is cleared", () => {
    expect(setCampoColumn({ nome: "Nome" }, "nome", "")).toEqual({});
  });
});

describe("canAdvanceFromMensagem", () => {
  it("needs an approved Modelo and a name", () => {
    expect(canAdvanceFromMensagem({ template: template(), name: "Turma A" })).toBe(true);
    expect(canAdvanceFromMensagem({ template: template(), name: "   " })).toBe(false);
    expect(canAdvanceFromMensagem({ template: null, name: "Turma A" })).toBe(false);
    expect(
      canAdvanceFromMensagem({ template: template({ approvalStatus: "PENDING" }), name: "x" })
    ).toBe(false);
  });
});

describe("canAdvanceFromPlanilha", () => {
  const base = {
    rowCount: 3,
    headers: ["Nome", "Telefone"],
    phoneColumn: "Telefone",
    unmatched: [] as string[],
  };
  it("passes with rows, a real phone column and every Campo matched", () => {
    expect(canAdvanceFromPlanilha(base)).toBe(true);
  });
  it("blocks on no rows, missing phone column or unmatched Campos", () => {
    expect(canAdvanceFromPlanilha({ ...base, rowCount: 0 })).toBe(false);
    expect(canAdvanceFromPlanilha({ ...base, phoneColumn: "" })).toBe(false);
    expect(canAdvanceFromPlanilha({ ...base, phoneColumn: "Outra" })).toBe(false);
    expect(canAdvanceFromPlanilha({ ...base, unmatched: ["data"] })).toBe(false);
  });
});

describe("spreadsheetLine", () => {
  it("counts the header row and is 1-based", () => {
    expect(spreadsheetLine(0)).toBe(2);
    expect(spreadsheetLine(4)).toBe(6);
  });
});

describe("saveBlocker", () => {
  const cap = { perCampaign: 60, remainingToday: 200 };
  const problem = (reason: "OVER_SENDING_CAP" | "INVALID_PHONE") => ({
    rowIndex: 0,
    rawPhone: "",
    reason,
    message: "",
  });

  it("allows saving when some rows are ready and none is over the Limite de envio", () => {
    expect(
      saveBlocker({ counts: { ready: 3 }, problems: [problem("INVALID_PHONE")], sendingCap: cap }),
    ).toBeNull();
  });
  it("blocks when nothing is ready", () => {
    expect(saveBlocker({ counts: { ready: 0 }, problems: [], sendingCap: cap })).toBe(
      "Nenhum destinatário está pronto para receber a mensagem.",
    );
  });
  it("blocks, saying the numbers, when the Planilha passes the Limite de envio", () => {
    expect(
      saveBlocker({
        counts: { ready: 60 },
        problems: [problem("OVER_SENDING_CAP"), problem("OVER_SENDING_CAP")],
        sendingCap: cap,
      }),
    ).toBe(
      "A planilha passa do Limite de envio: são 62 destinatários e o limite agora é 60. Divida a planilha em envios menores.",
    );
  });
});

describe("mensagemBlocker", () => {
  it("says why Continuar is disabled, Modelo first", () => {
    expect(mensagemBlocker({ template: null, name: "" })).toBe("Escolha um Modelo de mensagem para continuar.");
    expect(mensagemBlocker({ template: template({ approvalStatus: "PENDING" }), name: "Aviso" })).toContain("ainda não foi aprovado");
    expect(mensagemBlocker({ template: template(), name: "  " })).toBe("Escreva o nome do envio para continuar.");
  });

  it("is null exactly when Passo 1 can advance", () => {
    expect(mensagemBlocker({ template: template(), name: "Aviso" })).toBeNull();
    expect(canAdvanceFromMensagem({ template: template(), name: "Aviso" })).toBe(true);
  });
});

describe("defaultEnvioName", () => {
  it("is the Modelo's title and the day: Lembrete horário – 13/11", () => {
    expect(defaultEnvioName("lembrete_horario", new Date(2026, 10, 13))).toBe("Lembrete horário – 13/11");
  });

  it("stays within the name limit for a long Modelo name", () => {
    const name = defaultEnvioName("a".repeat(200), new Date(2026, 0, 5));
    expect(name.length).toBe(ENVIO_NAME_MAX_LENGTH);
    expect(name.endsWith(" – 05/01")).toBe(true);
  });
});

describe("confiraPreviews", () => {
  const rows = [
    { Nome: "Maria Souza", Telefone: "11 98765-4300" },
    { Nome: " ", Telefone: "21 99876-5400" },
  ];
  const ready = (rowIndex: number, phone: string) => ({ rowIndex, phone, values: {}, renderedText: `Olá ${rowIndex}` });

  it("shows each Destinatário's name from the Planilha with the phone written for people", () => {
    expect(confiraPreviews([ready(0, "5511987654300")], rows, nameColumnOf(["Nome", "Telefone"]))).toEqual([
      { id: "0", name: "Maria Souza", phone: "+55 11 98765-4300", text: "Olá 0" },
    ]);
  });

  it("leaves the name out when the row has none, or the Planilha has no name column", () => {
    expect(confiraPreviews([ready(1, "5521998765400")], rows, "Nome")[0].name).toBeNull();
    expect(confiraPreviews([ready(0, "5511987654300")], rows, nameColumnOf(["Telefone"]))[0].name).toBeNull();
  });
});

describe("sendLabel and remainingAfterSend", () => {
  it("names who receives the Envio", () => {
    expect(sendLabel(1)).toBe("Enviar para 1 Destinatário");
    expect(sendLabel(32)).toBe("Enviar para 32 Destinatários");
  });

  it("never goes below zero", () => {
    expect(remainingAfterSend(150, 32)).toBe(118);
    expect(remainingAfterSend(10, 32)).toBe(0);
  });
});

describe("discardDescription", () => {
  it("names only what the Operator entered", () => {
    expect(discardDescription({ modelo: true, name: true, planilha: true })).toBe(
      "O Modelo escolhido, o nome do envio e a Planilha carregada serão perdidos. Nenhuma mensagem foi enviada.",
    );
    expect(discardDescription({ modelo: true, name: false, planilha: false })).toBe(
      "O Modelo escolhido será perdido. Nenhuma mensagem foi enviada.",
    );
    expect(discardDescription({ modelo: false, name: false, planilha: true })).toBe(
      "A Planilha carregada será perdida. Nenhuma mensagem foi enviada.",
    );
  });

  it("is null when there is nothing to lose", () => {
    expect(discardDescription({ modelo: false, name: false, planilha: false })).toBeNull();
  });
});
