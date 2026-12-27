import { describe, expect, it } from "vitest";

import { MessageNotSentError, MessageSenderConnectionError, type SendRequest } from "@/lib/message-sender";
import { GRAPH_API_VERSION, MetaCloudAPI } from "@/lib/meta-cloud-api";
import { createMetaMessageSender, META_CAPABILITIES, metaTemplateName } from "@/lib/meta-message-sender";
import { OPT_OUT_CONFIRMATION, OPT_OUT_LINE } from "@/lib/opt-out";
import { CAPTURED, createFakeGraph, THROUGHPUT_LIMIT } from "@/lib/test-support/meta-graph-fake";
import { fakePng } from "@/lib/test-support/image-fixtures";

// Only Meta's Graph API edge is faked, answering with responses captured from the live API.
function setup() {
  const graph = createFakeGraph();
  const api = new MetaCloudAPI({ accessToken: "test-token", phoneNumberId: "100000000000001" }, graph.fetch);
  const sender = createMetaMessageSender({ meta: () => api });
  const attempts: (string | null)[] = [];
  const request = (overrides: Partial<SendRequest> = {}): SendRequest => ({
    senderNumber: { id: null, phone: null },
    recipient: "5511990000036",
    text: "Olá Ana, sua aula de Elétrica é amanhã.",
    template: { name: "Lembrete de Aula", values: { nome: "Ana", curso: "Elétrica" } },
    optOut: false,
    providerMessageId: null,
    recordSendAttempt: async (id) => {
      attempts.push(id);
    },
    ...overrides,
  });
  return { graph, sender, attempts, request };
}

describe("metaTemplateName", () => {
  it("turns a Modelo's name into the lowercase, underscored name Meta allows", () => {
    expect(metaTemplateName("Aviso de Reposição")).toBe("aviso_de_reposicao");
    expect(metaTemplateName("  Matrícula 2027 — 2ª chamada! ")).toBe("matricula_2027_2a_chamada");
  });
});

describe("MetaMessageSender", () => {
  it("declares an official API connection that Meta approves Templates for", () => {
    expect(META_CAPABILITIES).toMatchObject({
      connectionType: "official_api",
      approvalMode: "external",
      typingIndicator: false,
      warmUp: null,
    });
  });

  it("sends the Template with named parameters and returns Meta's message id", async () => {
    const { graph, sender, attempts, request } = setup();

    const id = await sender.send(request());

    expect(id).toBe("wamid.TEST1");
    expect(attempts).toEqual([null]);
    expect(graph.sends()).toEqual([
      {
        method: "POST",
        path: `/${GRAPH_API_VERSION}/100000000000001/messages`,
        authorization: "Bearer test-token",
        body: {
          messaging_product: "whatsapp",
          recipient_type: "individual",
          to: "5511990000036",
          type: "template",
          template: {
            name: "lembrete_de_aula",
            language: { code: "pt_BR" },
            components: [
              {
                type: "body",
                parameters: [
                  { type: "text", parameter_name: "nome", text: "Ana" },
                  { type: "text", parameter_name: "curso", text: "Elétrica" },
                ],
              },
            ],
          },
        },
      },
    ]);
  });

  it("sends a Template without Campos with no components", async () => {
    const { graph, sender, request } = setup();

    await sender.send(request({ template: { name: "hello_world", values: {} } }));

    expect(graph.sends()[0].body?.template).toEqual({ name: "hello_world", language: { code: "pt_BR" } });
  });

  it("sends free text when there is no Template, like the opt-out confirmation", async () => {
    const { graph, sender, request } = setup();

    await sender.send(request({ template: undefined, text: OPT_OUT_CONFIRMATION }));

    expect(graph.sends()[0].body).toMatchObject({ type: "text", text: { body: OPT_OUT_CONFIRMATION } });
  });

  it("adds the stop-word line to free text that carries an opt-out", async () => {
    const { graph, sender, request } = setup();

    await sender.send(request({ template: undefined, optOut: true }));

    expect(String((graph.sends()[0].body?.text as { body: string }).body)).toContain(OPT_OUT_LINE);
  });

  it("never sends again once Meta's id is known", async () => {
    const { graph, sender, attempts, request } = setup();

    expect(await sender.send(request({ providerMessageId: "wamid.EARLIER" }))).toBe("wamid.EARLIER");
    expect(graph.sends()).toEqual([]);
    expect(attempts).toEqual([]);
  });

  it("refuses a Template with an image before any attempt is recorded", async () => {
    const { graph, sender, attempts, request } = setup();

    await expect(sender.send(request({ image: fakePng() }))).rejects.toMatchObject({
      name: "MessageNotSentError",
      retryable: false,
    });
    expect(graph.sends()).toEqual([]);
    expect(attempts).toEqual([]);
  });

  it("reports Meta's refusal with its code and details, not as an unconfirmed send", async () => {
    const { graph, sender, request } = setup();
    graph.failNextSend(404, CAPTURED.templateMissing);

    const error = await sender.send(request()).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(MessageNotSentError);
    expect(error).toMatchObject({
      retryable: false,
      message:
        "Meta 132001: Template name does not exist in the translation (template name (nao_existe_teste) does not exist in pt_BR)",
    });
  });

  it("treats a parameter mismatch as permanent", async () => {
    const { graph, sender, request } = setup();
    graph.failNextSend(400, CAPTURED.parameterMismatch);

    await expect(sender.send(request())).rejects.toMatchObject({ name: "MessageNotSentError", retryable: false });
  });

  it("lets a throughput limit be retried", async () => {
    const { graph, sender, request } = setup();
    graph.failNextSend(400, THROUGHPUT_LIMIT);

    await expect(sender.send(request())).rejects.toMatchObject({ name: "MessageNotSentError", retryable: true });
  });

  it("turns a token error into a connection error, since every send would fail", async () => {
    const { graph, sender, request } = setup();
    graph.failNextSend(401, CAPTURED.authentication);

    await expect(sender.send(request())).rejects.toBeInstanceOf(MessageSenderConnectionError);
  });

  it("leaves a network failure unclassified: the send may have gone out", async () => {
    const api = new MetaCloudAPI({ accessToken: "t", phoneNumberId: "1" }, async () => {
      throw new TypeError("fetch failed");
    });
    const sender = createMetaMessageSender({ meta: () => api });

    const error = await sender
      .send({
        senderNumber: { id: null, phone: null },
        recipient: "5511990000036",
        text: "x",
        optOut: false,
        providerMessageId: null,
        recordSendAttempt: async () => {},
      })
      .catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(TypeError);
  });

  describe("assertConnection", () => {
    it("passes while the number is CONNECTED", async () => {
      const { sender } = setup();

      await expect(sender.assertConnection()).resolves.toBeDefined();
    });

    it("rejects a number that isn't connected", async () => {
      const { graph, sender } = setup();
      graph.setPhoneStatus(200, { status: "PENDING", id: "100000000000001" });

      await expect(sender.assertConnection()).rejects.toThrow(/não está conectado na Meta \(situação: PENDING\)/);
    });

    it("rejects when Meta refuses the token", async () => {
      const { graph, sender } = setup();
      graph.setPhoneStatus(401, CAPTURED.authentication);

      await expect(sender.assertConnection()).rejects.toBeInstanceOf(MessageSenderConnectionError);
    });
  });

  it("fails the send, not construction, when Meta isn't configured", () => {
    expect(() => new MetaCloudAPI({ accessToken: "", phoneNumberId: "" })).toThrow(/META_ACCESS_TOKEN/);
  });
});
