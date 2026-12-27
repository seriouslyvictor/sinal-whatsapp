import { describe, expect, it } from "vitest";

import { demoReply, streamDemoReply } from "@/lib/demo/assistant";
import { seedDemoState } from "@/lib/demo/state";
import { validateTemplateDraft } from "@/lib/template-rules";
import type { ModeloProposal } from "@/lib/assistant-modelo-tools";

// A Wednesday.
const NOW = new Date(2026, 9, 7, 12, 0);
const { templates } = seedDemoState(NOW.getTime());
const ask = (text: string) => demoReply({ messages: [{ role: "user", parts: [{ type: "text", text }] }] }, templates, NOW);

describe("the demo's scripted Assistente", () => {
  it("offers a Modelo with the values the request states", () => {
    expect(ask("Avisar que o atendimento de amanhã muda para as 20h")).toMatchObject({
      tool: "offer_template",
      output: { ok: true, oferta: { nome: "mudanca_horario", sharedValues: { data: "08/10", novo_horario: "20h" } } },
    });
    expect(ask("Lembrar da aula de sexta às 19h30")).toMatchObject({
      output: { oferta: { nome: "lembrete_horario", sharedValues: { data: "09/10", horario: "19h30" } } },
    });
  });

  it.each([
    ["Avisar a equipe que a reunião é dia 15 às 19h", { data: "15/10", horario: "19h" }],
    ["Lembrar os clientes de confirmar o horário até sexta", { prazo: "09/10" }],
    ["Cobrar o pagamento que vence dia 5", { vencimento: "05/11" }],
  ])("proposes a Modelo the app would save: %s", (request, sharedValues) => {
    const reply = ask(request);
    expect(reply).toMatchObject({ tool: "propose_template", output: { proposta: { sharedValues } } });
    const { proposta } = (reply as { output: { proposta: ModeloProposal } }).output;
    const variables = proposta.campos.map(({ nome, exemplo }) => ({ name: nome, example: exemplo }));
    expect(validateTemplateDraft({ name: proposta.nome, body: proposta.texto, variables, topic: proposta.assunto })).toEqual([]);
  });

  it("says its answers are ready-made when it has none", () => {
    expect(ask("Qual é a capital da França?")).toMatchObject({ kind: "text", text: expect.stringContaining("respostas são prontas") });
  });

  it("finds the columns the matcher missed", () => {
    const planilha = { templateId: "modelo-1", headers: ["Cliente", "Zap", "Curso"], sampleRows: [["Ana", "XXX", "Foto"]], phoneColumn: "Zap", columnMapping: {}, missing: ["nome", "servico"] };
    expect(demoReply({ planilha }, templates, NOW)).toMatchObject({
      tool: "set_column_matching",
      output: { ok: true, combinacao: { campos: { nome: "Cliente", servico: "Curso" } } },
    });
  });

  it("reads people out of a loose list and leaves the rest unread", () => {
    const colada = { templateId: "modelo-1", campos: [], turno: "attach" as const, linhas: ["Rita Alves (mãe do Caio) cel 11 90000-2001", "ligar amanhã"] };
    expect(demoReply({ colada }, templates, NOW)).toMatchObject({
      tool: "read_recipients",
      output: { ok: true, leitura: { destinatarios: [{ nome: "Rita Alves", telefone: "11900002001" }], naoLidas: [2] } },
    });
  });

  it("streams the shape the chat reads", async () => {
    const body = { messages: [{ role: "user", parts: [{ type: "text", text: "atendimento muda para as 20h" }] }] };
    const text = await streamDemoReply({ body, templates, now: NOW, signal: new AbortController().signal, delayMs: 0 }).text();
    expect(text).toContain('"type":"tool-output-available"');
    expect(text).toContain('"messageMetadata":{"finishReason":"tool-calls"}');
  });
});
