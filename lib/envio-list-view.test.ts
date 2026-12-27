import { describe, expect, it } from "vitest";

import type { CampaignStatusType } from "@/types/campaign";
import {
  envioActionHint,
  envioListDelivery,
  envioNeedsAction,
  envioStatusFilterOptions,
  envioStatusLabel,
  groupEnvios,
} from "@/lib/envio-list-view";

const base = { totalContacts: 32, deliveredCount: 28, sentCount: 28, skippedCount: 0, _count: { messages: 32 } };

describe("envioListDelivery", () => {
  it("answers how many of the expected Mensagens were delivered", () => {
    expect(envioListDelivery({ ...base, status: "RUNNING" })).toEqual({ kind: "delivery", text: "28 de 32 entregues", percent: 88, tone: "progress" });
  });

  it("leaves Não enviadas out of the expected total, like the Envio's own screen", () => {
    expect(envioListDelivery({ ...base, status: "RUNNING", deliveredCount: 1, skippedCount: 2 }).text).toBe("1 de 30 entregue");
  });

  it("says a Rascunho was not sent yet, with its Destinatários", () => {
    expect(envioListDelivery({ ...base, status: "DRAFT", deliveredCount: 0 })).toEqual({ kind: "not-started", text: "Ainda não enviado · 32 destinatários" });
    expect(envioListDelivery({ ...base, status: "PENDING", totalContacts: 1, _count: { messages: 1 } }).text).toBe("Ainda não enviado · 1 destinatário");
  });

  it("does not invent a total when the stored counters drifted from the Mensagens", () => {
    expect(envioListDelivery({ ...base, status: "COMPLETED", totalContacts: 0, deliveredCount: 0 })).toEqual({ kind: "unknown", text: "Abra o envio para ver a entrega" });
    expect(envioListDelivery({ ...base, status: "CANCELLED", totalContacts: 0, deliveredCount: 0, _count: { messages: 0 } }).text).toBe("Nenhuma mensagem para entregar");
  });

  it("prefers the per-status Mensagem counts over drifted stored counters", () => {
    const messageStats = { READ: 2, DELIVERED: 2, SENT: 1, QUEUED: 2, FAILED: 1, SKIPPED: 1 };
    expect(envioListDelivery({ ...base, status: "COMPLETED", totalContacts: 0, deliveredCount: 0, messageStats }))
      .toEqual({ kind: "delivery", text: "4 de 8 · 4 não entregues · 1 não enviada", percent: 50, tone: "partial" });
  });

  it("caps the bar at 100% when counters overshoot", () => {
    expect(envioListDelivery({ ...base, status: "COMPLETED", deliveredCount: 40 })).toMatchObject({ percent: 100, text: "40 de 32 entregues", tone: "complete" });
  });
});

describe("the list's delivery wording in each of the seven states", () => {
  const stats = (messageStats: Record<string, number>) => ({ ...base, messageStats });

  it("Rascunho and Pendente show no delivery counters, only who it will go to", () => {
    const rascunho = envioListDelivery({ ...base, status: "DRAFT", deliveredCount: 0 });
    const pendente = envioListDelivery({ ...base, status: "PENDING", ...stats({ QUEUED: 32 }) });
    expect(rascunho).toEqual({ kind: "not-started", text: "Ainda não enviado · 32 destinatários" });
    expect(pendente).toEqual(rascunho);
    expect(pendente.text).not.toMatch(/entregue|fila/);
  });

  it("Em execução and Pausada count what arrived out of what is expected", () => {
    const running = stats({ DELIVERED: 9, READ: 4, SENT: 6, QUEUED: 1, PENDING: 12 });
    expect(envioListDelivery({ ...running, status: "RUNNING" }).text).toBe("13 de 32 entregues");
    expect(envioListDelivery({ ...running, status: "PAUSED" }).text).toBe("13 de 32 entregues");
  });

  it("Cancelada says how many were not sent, never 'na fila'", () => {
    const cancelled = envioListDelivery({ ...stats({ DELIVERED: 5, READ: 1, SENT: 3, PENDING: 19 }), status: "CANCELLED" });
    expect(cancelled.text).toBe("6 de 28 entregues · 19 não enviadas");
    expect(cancelled.text).not.toMatch(/fila/);
    expect(envioListDelivery({ ...base, status: "CANCELLED", deliveredCount: 6, sentCount: 9, totalContacts: 28 }).text).toBe("6 de 28 entregues · 19 não enviadas");
  });

  it("a perfect Concluída reads as a full delivery, in green", () => {
    expect(envioListDelivery({ ...stats({ DELIVERED: 24, READ: 8 }), status: "COMPLETED" })).toEqual({ kind: "delivery", text: "32 de 32 entregues", percent: 100, tone: "complete" });
  });

  it("a partial Concluída is flagged on the list, and stays Concluída", () => {
    const partial = envioListDelivery({ ...stats({ DELIVERED: 21, READ: 5, SENT: 1, FAILED: 3, SKIPPED: 2 }), status: "COMPLETED" });
    expect(partial).toMatchObject({ text: "26 de 30 · 4 não entregues · 2 não enviadas", tone: "partial" });
  });

  it("a Concluída whose only shortfall is Não enviadas is flagged too", () => {
    expect(envioListDelivery({ ...stats({ DELIVERED: 28, SKIPPED: 2 }), status: "COMPLETED" })).toMatchObject({ text: "28 de 28 entregues · 2 não enviadas", tone: "partial" });
  });

  it("flags a partial Concluída from the stored counters when the Mensagens are not sent", () => {
    expect(envioListDelivery({ ...base, status: "COMPLETED", skippedCount: 2, deliveredCount: 26 })).toMatchObject({ text: "26 de 30 · 4 não entregues · 2 não enviadas", tone: "partial" });
  });

  it("Falhou keeps counting deliveries without hiding the failure", () => {
    expect(envioListDelivery({ ...stats({ DELIVERED: 3, FAILED: 4, PENDING: 17 }), status: "FAILED" })).toMatchObject({ text: "3 de 24 entregues", tone: "progress" });
  });
});

describe("envioStatusFilterOptions", () => {
  it("uses the badge labels and leaves out the momentary Pendente", () => {
    expect(envioStatusFilterOptions().map((option) => option.label)).toEqual([
      "Todos os status",
      "Em execução",
      "Pausada",
      "Concluída",
      "Rascunho",
      "Cancelada",
      "Falhou",
    ]);
    expect(envioStatusLabel("PAUSED")).toBe("Pausada");
    expect(envioStatusLabel("ALL")).toBeNull();
  });
});

const ALL_STATUS: CampaignStatusType[] = ["DRAFT", "PENDING", "RUNNING", "PAUSED", "COMPLETED", "CANCELLED", "FAILED"];

describe("grouping for every status", () => {
  it.each([
    ["DRAFT", true],
    ["PENDING", true],
    ["PAUSED", true],
    ["FAILED", true],
    ["RUNNING", false],
    ["COMPLETED", false],
    ["CANCELLED", false],
  ] as const)("%s needs the Operator: %s", (status, needs) => {
    expect(envioNeedsAction(status)).toBe(needs);
    const [group] = groupEnvios([{ id: "a", status }]);
    expect(group.key).toBe(needs ? "needs-action" : "history");
    expect(group.title).toBe(needs ? "Precisa de você" : "Histórico");
  });

  it("says what the Operator can do on needs-action rows only", () => {
    for (const status of ALL_STATUS) {
      expect(envioActionHint(status) !== null).toBe(envioNeedsAction(status));
    }
    expect(envioActionHint("PAUSED")).toBe("Pausada: continue o envio");
  });

  it("keeps order inside each group and leaves out an empty one", () => {
    const envios = ALL_STATUS.map((status) => ({ id: status, status }));
    const groups = groupEnvios(envios);
    expect(groups.map((g) => [g.title, g.envios.map((e) => e.id)])).toEqual([
      ["Precisa de você", ["DRAFT", "PENDING", "PAUSED", "FAILED"]],
      ["Histórico", ["RUNNING", "COMPLETED", "CANCELLED"]],
    ]);
    expect(groupEnvios([{ id: "x", status: "COMPLETED" as const }]).map((g) => g.title)).toEqual(["Histórico"]);
    expect(groupEnvios([])).toEqual([]);
  });
});
