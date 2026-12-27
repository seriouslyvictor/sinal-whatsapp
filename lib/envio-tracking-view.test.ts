import { describe, expect, it } from "vitest";

import { deliveredSentence, failedEnvioNextStep, deliverySummary, deliveryTone, honestStatusDisplay, isPartialCompletion, messageReason, messageStatusInEnvio, shortfallLine, skipReasonLabel, recipientPhoneDisplay, sharedValueEntries, startRefusalExplanation } from "@/lib/envio-tracking-view";

describe("sharedValueEntries", () => {
  it("lists each Campo that used a Shared Value, with its value", () => {
    expect(sharedValueEntries({ data: "15/12", horario: "19h" })).toEqual([
      { campo: "data", value: "15/12" },
      { campo: "horario", value: "19h" },
    ]);
  });

  it("is empty for an Envio saved before Shared Values, or without any", () => {
    expect(sharedValueEntries(null)).toEqual([]);
    expect(sharedValueEntries(undefined)).toEqual([]);
    expect(sharedValueEntries({})).toEqual([]);
  });

  it("ignores anything that is not text", () => {
    expect(sharedValueEntries({ data: "15/12", outro: 3 })).toEqual([{ campo: "data", value: "15/12" }]);
    expect(sharedValueEntries(["15/12"])).toEqual([]);
  });
});

describe("deliverySummary", () => {
  it("counts delivered from the Mensagens: Entregue plus Lida, out of all but Não enviada", () => {
    const summary = deliverySummary({ PENDING: 1, QUEUED: 2, SENT: 3, DELIVERED: 20, READ: 10, FAILED: 1, SKIPPED: 2 });
    expect(summary).toMatchObject({ expected: 37, delivered: 30, queued: 3, percent: 81 });
    expect(summary.statusLine).toBe("3 na fila · 3 enviadas · 20 entregues · 10 lidas · 1 não entregue · 2 não enviadas");
  });

  it("agrees with the Destinatários table: each Mensagem counted once in the status line", () => {
    const stats = { QUEUED: 4, DELIVERED: 7, READ: 1, FAILED: 2 };
    const counted = deliverySummary(stats).statusLine.split(" · ").reduce((sum, part) => sum + Number(part.split(" ")[0]), 0);
    expect(counted).toBe(14);
  });

  it("is zero, not a division by zero, for an Envio without Mensagens", () => {
    expect(deliverySummary({})).toEqual({ expected: 0, delivered: 0, percent: 0, queued: 0, skipped: 0, statusLine: "" });
  });

  it("uses the singular for one", () => {
    expect(deliverySummary({ READ: 1 }).statusLine).toBe("1 lida");
    expect(deliveredSentence({ delivered: 1, expected: 1 })).toBe("1 de 1 mensagem entregue");
    expect(deliveredSentence({ delivered: 18, expected: 32 })).toBe("18 de 32 mensagens entregues");
  });
});

describe("honestStatusDisplay", () => {
  const concluida = { status: "done" as const, label: "Concluída" };

  it("never shows Concluída while a Mensagem is still Na fila", () => {
    expect(honestStatusDisplay("COMPLETED", { DELIVERED: 3, QUEUED: 1 }, concluida)).toEqual({ status: "pending", label: "Ainda há mensagens na fila" });
    expect(honestStatusDisplay("COMPLETED", { DELIVERED: 3, PENDING: 1 }, concluida).label).not.toBe("Concluída");
  });

  it("keeps Concluída once nothing is Na fila", () => {
    expect(honestStatusDisplay("COMPLETED", { DELIVERED: 3, FAILED: 1 }, concluida)).toBe(concluida);
  });

  it("leaves other statuses alone", () => {
    const pausada = { status: "pending" as const, label: "Pausada" };
    expect(honestStatusDisplay("PAUSED", { QUEUED: 5 }, pausada)).toBe(pausada);
  });
});

describe("startRefusalExplanation", () => {
  it("points a disconnected number to the Número de envio screen", () => {
    const explanation = startRefusalExplanation("number_not_ready");
    expect(explanation.body).toContain("Nada foi enviado");
    expect(explanation.action).toEqual({ href: "/sender-number", label: "Conectar o Número de envio" });
  });

  it("names the Limite de envio and how to go on", () => {
    expect(startRefusalExplanation("sending_cap_exceeded").title).toContain("Limite de envio");
  });

  it("is neutral when no start was tried, and general for an unknown refusal", () => {
    expect(startRefusalExplanation(null).title).toBe("O envio ainda não começou");
    expect(startRefusalExplanation("unknown").title).toBe("O envio não começou");
  });
});

describe("recipientPhoneDisplay", () => {
  it("writes stored numbers for people, with or without the 9", () => {
    expect(recipientPhoneDisplay("5511987654300")).toBe("+55 11 98765-4300");
    expect(recipientPhoneDisplay("551190000000")).toBe("+55 11 9000-0000");
  });
  it("leaves anything else as stored", () => {
    expect(recipientPhoneDisplay("12345")).toBe("12345");
  });
});

describe("Cancelada Envio", () => {
  it("counts the Mensagens that never left as não enviadas, not na fila", () => {
    const summary = deliverySummary({ DELIVERED: 5, READ: 1, SENT: 3, PENDING: 19 }, "CANCELLED");
    expect(summary.statusLine).toBe("3 enviadas · 5 entregues · 1 lida · 19 não enviadas");
    expect(summary.skipped).toBe(19);
  });

  it("shows a Mensagem that never left as Não enviada, with the cancellation as its Motivo", () => {
    expect(messageStatusInEnvio("PENDING", "CANCELLED")).toBe("SKIPPED");
    expect(messageStatusInEnvio("QUEUED", "RUNNING")).toBe("QUEUED");
    expect(messageStatusInEnvio("SENT", "CANCELLED")).toBe("SENT");
    expect(messageReason({ status: "PENDING", errorMessage: null, skipReason: null }, "CANCELLED")).toBe("O envio foi cancelado antes de enviar");
  });
});

describe("Motivo", () => {
  it("says why a Mensagem is Não enviada, for every skip reason the app produces", () => {
    expect(skipReasonLabel("BLOCKLISTED")).toBe("Pediu para não receber");
    expect(skipReasonLabel(null)).toBe("Ficou fora do envio");
    expect(messageReason({ status: "SKIPPED", errorMessage: null, skipReason: "BLOCKLISTED" }, "COMPLETED")).toBe("Pediu para não receber");
  });

  it("keeps the failure reason for a failed Mensagem and a dash for the rest", () => {
    expect(messageReason({ status: "FAILED", errorMessage: "timeout", skipReason: null }, "COMPLETED")).toMatch(/interrompida/);
    expect(messageReason({ status: "READ", errorMessage: null, skipReason: null }, "COMPLETED")).toBe("—");
  });
});

describe("a partial Concluída", () => {
  it("is flagged only when something fell short, and a full delivery is green", () => {
    const partial = { delivered: 26, expected: 30, skipped: 2 };
    expect(shortfallLine(partial)).toBe("4 não entregues · 2 não enviadas");
    expect(isPartialCompletion("COMPLETED", partial)).toBe(true);
    expect(deliveryTone("COMPLETED", partial)).toBe("partial");
    expect(isPartialCompletion("COMPLETED", { delivered: 30, expected: 30, skipped: 0 })).toBe(false);
    expect(deliveryTone("COMPLETED", { delivered: 30, expected: 30, skipped: 0 })).toBe("complete");
    expect(deliveryTone("RUNNING", { delivered: 3, expected: 30, skipped: 0 })).toBe("progress");
  });
});

describe("failedEnvioNextStep", () => {
  const none = { retryable: 0, unreachable: 0, unconfirmed: 0, queued: 0 };

  it("offers a retry when some failures can still succeed, and says how many", () => {
    const step = failedEnvioNextStep({ ...none, retryable: 3 });
    expect(step).toMatchObject({ canRetry: true, retryCount: 3, offerNovoEnvio: false });
    expect(step.body).toContain("3 mensagens podem ser enviadas de novo");
  });

  it("counts Mensagens still Na fila as something a retry sends", () => {
    expect(failedEnvioNextStep({ ...none, queued: 1 })).toMatchObject({ canRetry: true, retryCount: 1 });
  });

  it("still offers the retry, and mentions the numbers to correct, when some failures are for good", () => {
    const step = failedEnvioNextStep({ ...none, retryable: 2, unreachable: 4 });
    expect(step.canRetry).toBe(true);
    expect(step.body).toContain("Número sem WhatsApp");
  });

  it("offers no retry when every Mensagem failed with Número sem WhatsApp, and points at the Planilha", () => {
    const step = failedEnvioNextStep({ ...none, unreachable: 5 });
    expect(step).toMatchObject({ canRetry: false, retryCount: 0, title: "Número sem WhatsApp", offerNovoEnvio: true });
    expect(step.body).toContain("corrija esses números na Planilha");
  });

  it("offers no retry for sends that may have arrived, and says to check with the Destinatário", () => {
    const step = failedEnvioNextStep({ ...none, unconfirmed: 2 });
    expect(step).toMatchObject({ canRetry: false, offerNovoEnvio: true });
    expect(step.body).toContain("Confira com ele antes de enviar de novo");
  });

  it("shows a next step even when there is nothing to retry and no reason to give", () => {
    const step = failedEnvioNextStep(none);
    expect(step.canRetry).toBe(false);
    expect(step.offerNovoEnvio).toBe(true);
    expect(step.body).toContain("novo envio");
  });
});
