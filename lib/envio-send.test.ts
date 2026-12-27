import { describe, expect, it } from "vitest";

import { envioPagePath, sendEnvio } from "@/lib/envio-send";
import type { CreateEnvioRequest } from "@/types/envio";

// Response bodies follow app/api/campaigns/route.ts (POST) and
// app/api/campaigns/[id]/control-response.ts (start).
const body: CreateEnvioRequest = {
  name: "Lembrete aula – 13/11",
  templateId: "t1",
  rows: [{ nome: "Maria", telefone: "11987654300" }],
  phoneColumn: "telefone",
  columnMapping: { nome: "nome" },
};

function json(status: number, data: unknown): Response {
  return new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json" } });
}

function fakeFetch(...responses: (Response | Error)[]) {
  const calls: { url: string; method?: string }[] = [];
  const fetchFn = async (url: string, init?: RequestInit): Promise<Response> => {
    calls.push({ url, method: init?.method });
    const next = responses.shift();
    if (!next) throw new Error(`unexpected request to ${url}`);
    if (next instanceof Error) throw next;
    return next;
  };
  return { fetchFn, calls };
}

const created = (): Response => json(200, {
  success: true,
  data: { id: "c1", name: body.name, status: "DRAFT", totalContacts: 1 },
  preparation: { previews: [], ready: [], problems: [], counts: { total: 1, ready: 1, problems: 0 }, sendingCap: { perCampaign: 50, remainingToday: 100 } },
});

describe("sendEnvio", () => {
  it("saves the Envio, then starts it", async () => {
    const { fetchFn, calls } = fakeFetch(created(), json(200, { success: true, data: {}, message: "Campaign started successfully" }));
    expect(await sendEnvio(body, fetchFn)).toEqual({ saved: true, id: "c1", refusal: null });
    expect(calls).toEqual([
      { url: "/api/campaigns", method: "POST" },
      { url: "/api/campaigns/c1/start", method: "POST" },
    ]);
  });

  it("keeps the saved Rascunho and reports why the start was refused", async () => {
    const { fetchFn } = fakeFetch(created(), json(409, { success: false, error: "Sender number is not connected", code: "number_not_ready" }));
    expect(await sendEnvio(body, fetchFn)).toEqual({ saved: true, id: "c1", refusal: "number_not_ready" });
  });

  it("reports an unknown refusal when the start fails without a code", async () => {
    const { fetchFn } = fakeFetch(created(), json(500, { success: false, error: "Failed to start campaign" }));
    expect(await sendEnvio(body, fetchFn)).toEqual({ saved: true, id: "c1", refusal: "unknown" });
  });

  it("claims no refusal when the start's answer is lost: the Envio's page shows its real state", async () => {
    const { fetchFn } = fakeFetch(created(), new TypeError("fetch failed"));
    expect(await sendEnvio(body, fetchFn)).toEqual({ saved: true, id: "c1", refusal: null });
  });

  it("never starts anything when saving fails, and says nothing was sent", async () => {
    const { fetchFn, calls } = fakeFetch(json(422, { success: false, error: "Nenhum destinatário está pronto para receber a mensagem." }));
    expect(await sendEnvio(body, fetchFn)).toEqual({
      saved: false,
      error: "Nenhum destinatário está pronto para receber a mensagem. Nenhuma mensagem foi enviada.",
      preparation: undefined,
    });
    expect(calls).toHaveLength(1);
  });

  it("says nothing was sent when the save request itself fails", async () => {
    const { fetchFn } = fakeFetch(new TypeError("fetch failed"));
    const outcome = await sendEnvio(body, fetchFn);
    expect(outcome.saved).toBe(false);
    if (!outcome.saved) expect(outcome.error).toContain("Nenhuma mensagem foi enviada");
  });
});

describe("envioPagePath", () => {
  it("lands on the Envio's page, with the refusal when there is one", () => {
    expect(envioPagePath("c1", null)).toBe("/campaigns/c1");
    expect(envioPagePath("c1", "sending_cap_exceeded")).toBe("/campaigns/c1?motivo=sending_cap_exceeded");
  });
});
