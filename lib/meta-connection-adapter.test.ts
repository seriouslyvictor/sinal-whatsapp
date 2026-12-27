import type { SenderNumber } from "@prisma/client";
import { describe, expect, it } from "vitest";

import { MetaCloudAPI } from "@/lib/meta-cloud-api";
import { createMetaConnectionAdapter } from "@/lib/meta-connection-adapter";
import { createMetaMessageSender } from "@/lib/meta-message-sender";
import { createMetaTemplateApprovals } from "@/lib/meta-template-approval";

type Call = { method: string; path: string; body: Record<string, unknown> | null };

/** Only the Graph API edge is faked, in the shapes Meta documents. */
function graph(answer: (call: Call) => unknown, status = 200) {
  const calls: Call[] = [];
  const api = new MetaCloudAPI(
    { accessToken: "test-token", phoneNumberId: "111", businessAccountId: "222" },
    async (input, init) => {
      const url = new URL(String(input));
      const call = {
        method: init?.method ?? "GET",
        path: (url.pathname + url.search).replace(/^\/v[\d.]+/, ""),
        body: init?.body ? JSON.parse(String(init.body)) : null,
      };
      calls.push(call);
      return Response.json(answer(call), { status });
    },
  );
  return { api, calls };
}

const NUMBER = {} as SenderNumber;
const CONNECTED = { status: "CONNECTED", display_phone_number: "+55 31 98412-7306", verified_name: "Espaço Aurora", id: "111" };

describe("Meta connection adapter", () => {
  it("names the configured number, with nothing to pair and no token to store", async () => {
    const adapter = createMetaConnectionAdapter(() => graph(() => CONNECTED).api);
    expect(adapter.methods).toEqual([]);
    expect(await adapter.setup()).toEqual({ providerAccountId: "111", credentials: {} });
    expect(await adapter.inspect(NUMBER)).toEqual({ connected: true, phone: "5531984127306" });
  });

  it("is not ready until Meta says the number is connected", async () => {
    const adapter = createMetaConnectionAdapter(() => graph(() => ({ ...CONNECTED, status: "PENDING" })).api);
    expect((await adapter.inspect(NUMBER)).connected).toBe(false);
  });

  it("reads the profile Recipients see", async () => {
    const { api } = graph(({ path }) => (path.includes("whatsapp_business_profile") ? { data: [{ about: "Avisos", profile_picture_url: "https://x.test/p" }] } : CONNECTED));
    expect(await createMetaConnectionAdapter(() => api).readProfile(NUMBER)).toEqual({
      name: "Espaço Aurora",
      about: "Avisos",
      picture: { id: "https://x.test/p", url: "https://x.test/p" },
    });
  });

  it("tells a rejected token from an outage", async () => {
    const adapter = createMetaConnectionAdapter(() => graph(() => ({ error: { message: "no", code: 190 } }), 401).api);
    const error = await adapter.inspect(NUMBER).catch((reason: unknown) => reason);
    expect(adapter.classifyFailure(error)).toMatchObject({ code: "credentials_rejected", retryable: false });
    expect(adapter.classifyFailure(new TypeError("fetch failed"))).toMatchObject({ code: "unreachable", retryable: true });
  });

  it("never sends an Envio from another number than its own", async () => {
    const sender = createMetaMessageSender({ meta: () => graph(() => CONNECTED).api });
    await expect(sender.assertConnection({ id: "x", phone: "5531984127306" })).resolves.toBeDefined();
    await expect(sender.assertConnection({ id: "x", phone: "5531984127307" })).rejects.toThrow(/mudou/);
  });
});

describe("Meta Template approvals", () => {
  const draft = { name: "Aviso de Horário", body: "Olá, {{nome}}! Até logo.", variables: [{ name: "nome", example: "Rita" }] };

  it("submits the Modelo with an example for each Campo", async () => {
    const { api, calls } = graph(() => ({ id: "1", status: "PENDING" }));
    expect(await createMetaTemplateApprovals(() => api).submit(draft)).toBeNull();
    expect(calls).toEqual([
      {
        method: "POST",
        path: "/222/message_templates",
        body: {
          name: "aviso_de_horario",
          language: "pt_BR",
          category: "UTILITY",
          parameter_format: "NAMED",
          components: [
            { type: "BODY", text: draft.body, example: { body_text_named_params: [{ param_name: "nome", example: "Rita" }] } },
          ],
        },
      },
    ]);
  });

  it("gives Meta's reason when it refuses, and fails when Meta is down", async () => {
    const refusal = { error: { message: "Invalid parameter", code: 100, error_data: { details: "name exists" } } };
    expect(await createMetaTemplateApprovals(() => graph(() => refusal, 400).api).submit(draft)).toContain("name exists");
    await expect(createMetaTemplateApprovals(() => graph(() => refusal, 503).api).submit(draft)).rejects.toThrow();
  });

  it("reads every page of statuses, in Portuguese only", async () => {
    const { api } = graph(({ path }) =>
      path.includes("after=")
        ? { data: [{ name: "b", status: "PAUSED", language: "pt_BR" }] }
        : {
            data: [{ name: "a", status: "APPROVED", language: "pt_BR" }, { name: "c", status: "APPROVED", language: "en" }],
            paging: { cursors: { after: "x" }, next: "https://x.test" },
          },
    );
    expect(await createMetaTemplateApprovals(() => api).statuses(["a", "b", "c"])).toEqual(new Map([["a", "APPROVED"], ["b", "REJECTED"]]));
  });
});
