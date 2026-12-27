import { describe, expect, it } from "vitest";

import type { LiveEnvio } from "@/components/app-shell/live-state";
import { firstSteps, greetingFor, resumeItems } from "@/lib/home-view";

function envio(overrides: Partial<LiveEnvio> = {}): LiveEnvio {
  return {
    id: "e1",
    name: "Aviso de reunião",
    status: "RUNNING",
    totalContacts: 240,
    sentCount: 120,
    deliveredCount: 100,
    failedCount: 8,
    skippedCount: 0,
    ...overrides,
  };
}

describe("greetingFor", () => {
  it("greets by the time of day", () => {
    expect(greetingFor(5)).toBe("Bom dia");
    expect(greetingFor(11)).toBe("Bom dia");
    expect(greetingFor(12)).toBe("Boa tarde");
    expect(greetingFor(17)).toBe("Boa tarde");
    expect(greetingFor(18)).toBe("Boa noite");
    expect(greetingFor(0)).toBe("Boa noite");
    expect(greetingFor(4)).toBe("Boa noite");
  });
});

describe("firstSteps", () => {
  it("lists pairing, the first Modelo and the first Envio, in order", () => {
    const view = firstSteps({ numberConnected: false, templateCount: 0, envioCount: 0 });
    expect(view.steps.map((step) => step.id)).toEqual(["numero", "modelo", "envio"]);
    expect(view.steps.every((step) => !step.done)).toBe(true);
    expect(view).toMatchObject({ done: 0, total: 3, finished: false });
  });

  it("marks what is already done and counts it", () => {
    const view = firstSteps({ numberConnected: true, templateCount: 2, envioCount: 0 });
    expect(view.steps.map((step) => step.done)).toEqual([true, true, false]);
    expect(view).toMatchObject({ done: 2, total: 3, finished: false });
  });

  it("is finished once every step is done", () => {
    expect(firstSteps({ numberConnected: true, templateCount: 1, envioCount: 4 }).finished).toBe(true);
  });

  it("points each step at the place it is done", () => {
    const hrefs = firstSteps({ numberConnected: false, templateCount: 0, envioCount: 0 }).steps.map((s) => s.href);
    expect(hrefs).toEqual(["/sender-number", "/templates?novo=1", null]);
  });
});

describe("resumeItems", () => {
  it("shows a running Envio with its progress and a way to follow it", () => {
    const [item] = resumeItems([envio()], []);
    expect(item).toMatchObject({
      id: "e1",
      name: "Aviso de reunião",
      status: "RUNNING",
      detail: "128 de 240 enviadas",
      action: "Acompanhar",
      href: "/campaigns/e1",
      percent: 53,
    });
  });

  it("offers to continue a paused Envio where it stopped", () => {
    const [item] = resumeItems([envio({ status: "PAUSED", sentCount: 61, failedCount: 0, totalContacts: 95 })], []);
    expect(item).toMatchObject({ detail: "Pausado em 61 de 95", action: "Continuar", percent: 64 });
  });

  it("says a pending Envio is waiting to start", () => {
    const [item] = resumeItems([envio({ status: "PENDING", sentCount: 0, failedCount: 0 })], []);
    expect(item).toMatchObject({ detail: "Na fila para começar", action: "Acompanhar" });
  });

  it("lists drafts after Envios in flight, with no progress", () => {
    const items = resumeItems([envio()], [{ id: "d1", name: "Matrícula 2027", totalContacts: 80 }]);
    expect(items.map((item) => item.id)).toEqual(["e1", "d1"]);
    expect(items[1]).toMatchObject({
      status: "DRAFT",
      detail: "Rascunho · 80 destinatários",
      action: "Abrir",
      href: "/campaigns/d1",
      percent: null,
    });
  });

  it("keeps the list short", () => {
    const live = [envio({ id: "a" }), envio({ id: "b" }), envio({ id: "c" })];
    const drafts = [{ id: "d", name: "x", totalContacts: 1 }, { id: "e", name: "y", totalContacts: 1 }];
    expect(resumeItems(live, drafts).map((item) => item.id)).toEqual(["a", "b", "c", "d"]);
  });
});
