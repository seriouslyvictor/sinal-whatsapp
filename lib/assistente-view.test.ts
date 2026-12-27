import { describe, expect, it } from "vitest";

import {
  activeToolAction,
  assistenteProblem,
  latestOffer,
  latestProposal,
  offerFields,
  offerHandoff,
  offerPreview,
  type AssistenteOffer,
} from "@/lib/assistente-view";

const offer: AssistenteOffer = {
  templateId: "m-1",
  nome: "reuniao_de_pais",
  sharedValues: { data: "15/11", horario: "19h" },
};

const modelo = {
  body: "Olá, {{nome}}! Reunião de pais em {{data}} às {{horario}} no {{local}}.",
  variables: [{ name: "nome" }, { name: "data" }, { name: "horario" }, { name: "local" }],
};

function offerPart(output: unknown, state = "output-available") {
  return { type: "tool-offer_template", toolCallId: "c1", state, input: {}, output };
}

describe("latestOffer", () => {
  it("finds the accepted offer in an Assistente reply", () => {
    const message = { parts: [{ type: "step-start" }, offerPart({ ok: true, oferta: offer })] };
    expect(latestOffer(message)).toEqual(offer);
  });

  it("takes the last accepted offer when the model corrected itself", () => {
    const corrected = { ...offer, sharedValues: { data: "16/11" } };
    const message = {
      parts: [
        offerPart({ ok: false, problema: "Campo sala não existe" }),
        offerPart({ ok: true, oferta: offer }),
        offerPart({ ok: true, oferta: corrected }),
      ],
    };
    expect(latestOffer(message)).toEqual(corrected);
  });

  it("finds nothing in a refused, still-running or text-only reply", () => {
    expect(latestOffer({ parts: [offerPart({ ok: false, problema: "x" })] })).toBeNull();
    expect(latestOffer({ parts: [offerPart(undefined, "input-available")] })).toBeNull();
    expect(latestOffer({ parts: [{ type: "text", text: "Qual turma?" }] })).toBeNull();
  });
});

describe("latestProposal", () => {
  const proposta = {
    nome: "reuniao_de_pais",
    assunto: "EVENTOS",
    texto: "Olá, {{nome}}! Reunião em {{data}}.",
    campos: [
      { nome: "nome", exemplo: "Maria" },
      { nome: "data", exemplo: "15/12" },
    ],
    sharedValues: { data: "15/11" },
  };
  const proposalPart = (output: unknown, state = "output-available") => ({
    type: "tool-propose_template",
    toolCallId: "c2",
    state,
    input: {},
    output,
  });

  it("finds the last accepted proposal, never a refused one", () => {
    const message = {
      parts: [proposalPart({ ok: false, problema: "O texto não pode começar com um Campo." }), proposalPart({ ok: true, proposta })],
    };
    expect(latestProposal(message)).toEqual(proposta);
  });

  it("finds nothing in a refused or still-running proposal, or in an offer", () => {
    expect(latestProposal({ parts: [proposalPart({ ok: false, problema: "x" })] })).toBeNull();
    expect(latestProposal({ parts: [proposalPart(undefined, "input-available")] })).toBeNull();
    expect(latestProposal({ parts: [offerPart({ ok: true, oferta: offer })] })).toBeNull();
  });
});

describe("offerFields", () => {
  it("lists every Campo: the stated ones filled, the others empty and not guessed", () => {
    expect(offerFields(offer, modelo)).toEqual([
      { campo: "nome", value: "", stated: false },
      { campo: "data", value: "15/11", stated: true },
      { campo: "horario", value: "19h", stated: true },
      { campo: "local", value: "", stated: false },
    ]);
  });
});

describe("offerPreview", () => {
  it("fills the message with the values on the card and keeps the other Campos as blanks", () => {
    expect(offerPreview(modelo.body, { data: "15/11", horario: "19h", local: "  " })).toEqual([
      { type: "text", value: "Olá, " },
      { type: "campo", value: "nome" },
      { type: "text", value: "! Reunião de pais em " },
      { type: "value", value: "15/11" },
      { type: "text", value: " às " },
      { type: "value", value: "19h" },
      { type: "text", value: " no " },
      { type: "campo", value: "local" },
      { type: "text", value: "." },
    ]);
  });
});

describe("offerHandoff", () => {
  it("hands Novo envio the Operator's edits, not the offer as it came", () => {
    expect(offerHandoff(offer, { nome: "", data: " 16/11 ", horario: "19h", local: "Auditório" })).toEqual({
      templateId: "m-1",
      sharedValues: { data: "16/11", horario: "19h", local: "Auditório" },
    });
  });
});

describe("assistenteProblem", () => {
  it("has nothing to say when the reply went through: an answer, or an accepted offer", () => {
    expect(assistenteProblem({ error: undefined, finishReason: "stop", offered: false })).toBeNull();
    expect(assistenteProblem({ error: undefined, finishReason: "tool-calls", offered: true })).toBeNull();
    expect(assistenteProblem({ error: undefined, finishReason: undefined, offered: false })).toBeNull();
  });

  it("offers a retry when the reply stopped short: at the step limit without an offer, or cut off", () => {
    const failed = { kind: "failed", message: "O Assistente não conseguiu responder agora. Tente de novo." };
    expect(assistenteProblem({ error: undefined, finishReason: "tool-calls", offered: false })).toEqual(failed);
    expect(assistenteProblem({ error: undefined, finishReason: "length", offered: false })).toEqual(failed);
    expect(assistenteProblem({ error: undefined, finishReason: "other", offered: false })).toEqual(failed);
  });

  it("says a reply blocked by the provider's safety filter won't change on retry, and points to Novo envio", () => {
    expect(assistenteProblem({ error: undefined, finishReason: "content-filter", offered: false })).toEqual({
      kind: "blocked",
      message:
        "O serviço de IA não respondeu a este pedido por causa do filtro de segurança dele. Tentar de novo não muda a resposta: comece pelo Novo envio e escolha o Modelo de mensagem.",
    });
  });

  it("shows the route's own pt-BR error, such as a message over the size limit", () => {
    const error = new Error(JSON.stringify({ error: "A mensagem passou de 2.000 caracteres. Escreva só o que o aviso precisa." }));
    expect(assistenteProblem({ error, finishReason: undefined, offered: false })).toEqual({
      kind: "failed",
      message: "A mensagem passou de 2.000 caracteres. Escreva só o que o aviso precisa.",
    });
  });

  it("offers a retry for any other failure, interruption or rate limit, without its technical text", () => {
    for (const error of [new Error("Failed to fetch"), new Error("429 Too Many Requests"), new Error("")]) {
      expect(assistenteProblem({ error, finishReason: undefined, offered: false })).toEqual({
        kind: "failed",
        message: "O Assistente não conseguiu responder agora. Tente de novo.",
      });
    }
  });
});

describe("activeToolAction", () => {
  it("labels an in-flight tool call while the turn is busy", () => {
    expect(activeToolAction({ parts: [{ type: "tool-get_template", state: "input-available" }] }, true)).toBe(
      "Lendo o Modelo de mensagem…",
    );
    expect(activeToolAction({ parts: [{ type: "tool-set_column_matching", state: "input-streaming" }] }, true)).toBe(
      "Combinando as colunas da Planilha…",
    );
    expect(activeToolAction({ parts: [{ type: "tool-read_recipients", state: "input-available" }] }, true)).toBe(
      "Lendo a lista colada…",
    );
  });

  it("returns null once the tool finishes, errors, or the operator stops the turn", () => {
    expect(activeToolAction({ parts: [{ type: "tool-get_template", state: "output-available" }] }, true)).toBeNull();
    expect(activeToolAction({ parts: [{ type: "tool-get_template", state: "output-error" }] }, true)).toBeNull();
    expect(activeToolAction({ parts: [{ type: "tool-get_template", state: "input-available" }] }, false)).toBeNull();
    expect(activeToolAction(undefined, true)).toBeNull();
  });

  it("hides get_template once an offer is already accepted on the same reply", () => {
    expect(
      activeToolAction(
        {
          parts: [
            { type: "tool-get_template", state: "input-available" },
            { type: "tool-offer_template", state: "output-available", output: { ok: true, oferta: offer } },
          ],
        },
        true,
      ),
    ).toBeNull();
  });
});
