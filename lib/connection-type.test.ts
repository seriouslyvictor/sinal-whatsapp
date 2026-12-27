import { describe, expect, it } from "vitest";
import { describeConnectionType, templateWarnings } from "@/lib/connection-type";
import { EVOLUTION_CAPABILITIES } from "@/lib/evolution-capabilities";
import type { MessageSenderCapabilities } from "@/lib/message-sender";

const OFFICIAL: MessageSenderCapabilities = {
  connectionType: "official_api",
  pacing: { minGapSeconds: 1, maxGapSeconds: 1 },
  typingIndicator: false,
  dailyMaximum: 250,
  warmUp: null,
  supportsQuickReplyButtons: true,
  approvalMode: "external",
};

describe("describeConnectionType", () => {
  it("describes the Evolution capabilities as WhatsApp Web", () => {
    expect(describeConnectionType(EVOLUTION_CAPABILITIES, { ceiling: 100, limit: 100, warmUp: null })).toEqual({
      connectionType: "whatsapp_web",
      label: "WhatsApp Web (aparelho conectado)",
      interval: "20 a 40 segundos, de propósito, para proteger o número.",
      dailyLimit: "100 envios",
      buttons: "Não disponíveis neste tipo de conexão",
      approval: "Feita pelo próprio aplicativo (teste)",
      risk: expect.stringContaining("banir o número"),
      staffNote: "Peça aos Destinatários que salvem este número e respondam a primeira mensagem: isso reduz o risco de bloqueio.",
    });
  });

  it("describes an official API connection", () => {
    const view = describeConnectionType(OFFICIAL, { ceiling: 250, limit: 250, warmUp: null });
    expect(view.label).toBe("API oficial do WhatsApp");
    expect(view.interval).toBe("1 segundo");
    expect(view.dailyLimit).toBe("250 envios");
    expect(view.buttons).toBe("Disponíveis");
    expect(view.approval).toBe("Feita pelo WhatsApp");
    expect([view.risk, view.staffNote]).toEqual([null, null]);
  });

  it("shows today's figure and when the Warm-up ends", () => {
    const warmUp = { perDay: 50, endsOn: new Date(2026, 9, 28) };
    expect(describeConnectionType(EVOLUTION_CAPABILITIES, { ceiling: 100, limit: 50, warmUp }).dailyLimit).toBe(
      "100 envios (hoje: 50, número em aquecimento até 28/10)",
    );
  });
});

describe("templateWarnings", () => {
  const web = "whatsapp_web" as const;
  it("warns when the text has no Campo", () => {
    expect(templateWarnings("Aula amanhã às 19h", web)).toEqual([
      { code: "no_variable", message: "Inclua o nome do Destinatário ({{nome}}) para que cada aviso seja diferente" },
    ]);
  });
  it("does not warn about a clean text with a Campo", () => {
    expect(templateWarnings("Olá {{nome}}, aula amanhã", web)).toEqual([]);
  });
  it.each(["https://curso.com/x", "http://a.b", "veja www.curso.com", "acesse curso.com.br hoje", "site.org", "bit.ly/abc"])("flags a link in %s", (text) => {
    expect(templateWarnings(`Olá {{nome}} ${text}`, web).map((w) => w.code)).toEqual(["link"]);
  });
  it("warns about a link message too", () => {
    expect(templateWarnings("{{nome}} https://x.com", web)[0].message).toBe("Links aumentam o risco de bloqueio neste tipo de conexão");
  });
  it.each(["R$ 10.50", "dia 15.10", "Olá {{link}}", "Fim. Próxima aula", "versão 2.0", "veja o edital.pdf", "fim.Aviso", "Sr.Silva"])("does not flag %s as a link", (text) => {
    expect(templateWarnings(`{{nome}} ${text}`, web)).toEqual([]);
  });
  it("returns both warnings", () => {
    expect(templateWarnings("veja https://x.com", web).map((w) => w.code)).toEqual(["no_variable", "link"]);
  });
  it("returns nothing for a blank body", () => {
    expect(templateWarnings("   ", web)).toEqual([]);
  });
  it("returns nothing for other connection types or none", () => {
    expect(templateWarnings("veja https://x.com", OFFICIAL.connectionType)).toEqual([]);
    expect(templateWarnings("veja https://x.com", null)).toEqual([]);
  });
});
