import { describe, expect, it, vi } from "vitest";

import { createDemoBackend } from "@/lib/demo/backend";
import { samplePlanilha } from "@/lib/demo/sample-planilha";
import { seedDemoState } from "@/lib/demo/state";
import { readPlanilha } from "@/lib/assistente-planilha";
import { parseSpreadsheetFile } from "@/lib/spreadsheet-upload";
import { templateFormData } from "@/lib/template-image-view";
import { fakePng } from "@/lib/test-support/image-fixtures";

const NOON = new Date(2026, 9, 7, 12, 0).getTime();

function openDemo() {
  let now = NOON;
  const state = seedDemoState(now);
  const handle = createDemoBackend({ state, now: () => now, replyDelayMs: 0 });
  async function call(method: string, path: string, body?: unknown) {
    const init = body === undefined ? {} : body instanceof FormData ? { body } : { body: JSON.stringify(body), headers: { "Content-Type": "application/json" } };
    const response = await handle(new Request(`https://demo.test/api/${path}`, { method, ...init }));
    const text = await response.text();
    return { status: response.status, body: text.startsWith("{") ? JSON.parse(text) : text };
  }
  return { state, call, pass: (seconds: number) => (now += seconds * 1000) };
}

async function samplePayload(templateId = "modelo-1") {
  const parsed = await parseSpreadsheetFile(samplePlanilha());
  if (!parsed.ok) throw new Error(parsed.error);
  const { phoneColumn, columnMapping } = readPlanilha(parsed.fileName, parsed.headers, parsed.rows, ["nome", "servico", "data", "horario"]);
  return { templateId, rows: parsed.rows, phoneColumn, columnMapping };
}

describe("the demo's in-browser API", () => {
  it("matches the sample Planilha by itself and shows one row per kind of problem", async () => {
    const { call } = openDemo();
    const payload = await samplePayload();
    expect(payload.phoneColumn).toBe("Telefone");
    expect(Object.keys(payload.columnMapping).sort()).toEqual(["data", "horario", "nome", "servico"]);

    const { body } = await call("POST", "campaigns/prepare", payload);
    expect(body.data.counts).toEqual({ total: 14, ready: 10, problems: 4 });
    expect(body.data.problems.map((p: { reason: string }) => p.reason).sort()).toEqual(["BLOCKLISTED", "DUPLICATE", "INVALID_PHONE", "NO_WHATSAPP"]);
  });

  it("sends an Envio to the end without calling the network", async () => {
    const network = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("the demo must not call the network"));
    const { call, pass } = openDemo();
    const created = await call("POST", "campaigns", { ...(await samplePayload()), name: "Meu envio" });
    const id = created.body.data.id;
    expect((await call("POST", `campaigns/${id}/start`)).body.success).toBe(true);

    pass(6);
    const midway = await call("GET", `campaigns/${id}?includeMessages=true`);
    expect(midway.body.data.status).toBe("RUNNING");
    expect(midway.body.data.sentCount).toBeGreaterThan(0);

    pass(60);
    const ended = await call("GET", `campaigns/${id}?includeMessages=true`);
    expect(ended.body.data).toMatchObject({ status: "COMPLETED", sentCount: 10, failedCount: 0 });
    expect(ended.body.data.readCount).toBeGreaterThan(0);
    expect(network).not.toHaveBeenCalled();
    network.mockRestore();
  });

  it("pauses, continues and cancels, and refuses what the app refuses", async () => {
    const { call, pass } = openDemo();
    const running = "envio-4";
    expect((await call("POST", `campaigns/${running}/pause`)).body.data.status).toBe("PAUSED");
    const before = (await call("GET", `campaigns/${running}`)).body.data.sentCount;
    pass(30);
    expect((await call("GET", `campaigns/${running}`)).body.data.sentCount).toBe(before);
    expect((await call("POST", `campaigns/${running}/resume`)).body.data.status).toBe("RUNNING");
    expect((await call("DELETE", `campaigns/${running}`)).status).toBe(400);
    expect((await call("POST", `campaigns/${running}/cancel`)).body.data.status).toBe("CANCELLED");
    expect(await call("POST", `campaigns/${running}/start`)).toMatchObject({ status: 409, body: { code: "invalid_campaign_state" } });
  });

  it("refuses to send with the number disconnected, until it is paired again", async () => {
    const { call, pass } = openDemo();
    await call("DELETE", "sender-number", { phone: "5511900009999" });
    expect((await call("POST", "campaigns/envio-1/start")).body.code).toBe("number_not_ready");
    expect((await call("POST", "sender-number", { method: "qr", requestId: "1" })).body).toMatchObject({ state: "awaiting", ready: false, challenge: { kind: "qr" } });
    pass(10);
    expect((await call("GET", "sender-number")).body).toMatchObject({ state: "connected", ready: true, challenge: null });
  });

  it("reopens a Rascunho at Confira and replaces it", async () => {
    const { call, state } = openDemo();
    const { handoff } = (await call("GET", "campaigns/envio-1/confira")).body.data;
    const total = state.envios.length;
    const created = await call("POST", "campaigns", { ...handoff.planilha, templateId: handoff.templateId, name: "De novo", replacesDraftId: "envio-1" });
    expect(created.body.data.totalContacts).toBe(32);
    expect(state.envios).toHaveLength(total);
  });

  it("lists what needs the Operator first", async () => {
    const { call } = openDemo();
    const { body } = await call("GET", "campaigns?page=1&limit=5");
    expect(body.data.map((e: { status: string }) => e.status)).not.toContain("COMPLETED");
    expect(body.pagination).toEqual({ page: 1, limit: 5, total: 11, totalPages: 3 });
  });

  it("saves a Modelo with an image, by the app's own rules", async () => {
    const { call } = openDemo();
    const draft = { name: "aviso_teste", body: "Oi, {{nome}}! Tudo certo por aqui.", variables: [{ name: "nome", example: "Ana" }] };
    const image = new File([new Uint8Array(fakePng().bytes)], "foto.png", { type: "image/png" });
    const saved = await call("POST", "templates", templateFormData(draft, image));
    expect(saved).toMatchObject({ status: 201, body: { template: { name: "aviso_teste", hasImage: true } } });
    expect((await call("POST", "templates", draft)).body.violations[0].code).toBe("name_taken");
    expect((await call("DELETE", `templates/${saved.body.template.id}`)).body.outcome).toBe("deleted");
    expect((await call("DELETE", "templates/modelo-1")).body.outcome).toBe("archived");
    expect((await call("PATCH", "templates/modelo-2", draft)).status).toBe(409);
  });

  it("keeps Não enviar para as the app does", async () => {
    const { call } = openDemo();
    const added = await call("POST", "blocklist", { phone: "11 90000-7777" });
    expect(added).toMatchObject({ status: 201, body: { status: "added" } });
    expect((await call("POST", "blocklist", { phone: "11 90000-7777" })).body.status).toBe("duplicate");
    expect((await call("POST", "blocklist/remove", { ids: ["bloqueio-1"] })).body.code).toBe("justification_required");
    expect((await call("POST", "blocklist/remove", { ids: ["bloqueio-1"], justification: "Pediu para voltar" })).body.removed).toBe(1);
    const imported = await call("POST", "blocklist/import", { phones: [{ rowNumber: 2, value: "11 90000-8888" }, { rowNumber: 3, value: "x" }], dryRun: true });
    expect(imported.body).toMatchObject({ newCount: 1, added: [], invalid: [{ rowNumber: 3 }] });
  });

  it("answers the status screens and refuses anything else", async () => {
    const { call } = openDemo();
    const live = (await call("GET", "live-status")).body;
    expect(live.envios).toHaveLength(3);
    expect(live.remainingToday).toBeGreaterThan(20);
    expect((await call("GET", "dashboard/stats?period=today")).body.data.sent.total).toBe(live.sentToday);
    expect((await call("GET", "sender-number/connection-type")).body.connectionType).toBe("whatsapp_web");
    expect((await call("GET", "sender-number/profile")).body.profile.name).toBeTruthy();
    expect((await call("GET", "webhooks/evolution")).status).toBe(404);
  });

  it("survives a reload through JSON", () => {
    const { state } = openDemo();
    expect(JSON.parse(JSON.stringify(state))).toEqual(state);
  });
});
