import { describe, expect, it } from "vitest";

import { isStopWord, OPT_OUT_BUTTON, OPT_OUT_FOOTER, OPT_OUT_LINE, optOutPreview, withOptOutLine } from "./opt-out";

describe("isStopWord", () => {
  it.each(["SAIR", "sair", "  Sair  ", "PARAR", "parar", "CANCELAR", "Cancelar", "STOP", "stop", "Sáir", "PÁRAR", "\tstop\n"])(
    "accepts %j",
    (text) => {
      expect(isStopWord(text)).toBe(true);
    },
  );

  it.each(["Posso sair mais cedo hoje?", "quero sair", "sair sair", "sairr", "", "   ", "STOPP", "não", "Sair da lista por favor", "sair."])(
    "rejects %j",
    (text) => {
      expect(isStopWord(text)).toBe(false);
    },
  );
});

describe("the opt-out the Recipient sees", () => {
  it("keeps the button label within Meta's 25-character quick-reply limit", () => {
    expect(OPT_OUT_BUTTON.label.length).toBeLessThanOrEqual(25);
  });

  it("appends the stop-word line after a blank line", () => {
    expect(withOptOutLine("Olá Maria, a aula de amanhã começa às 8h.")).toBe(
      `Olá Maria, a aula de amanhã começa às 8h.\n\n${OPT_OUT_LINE}`,
    );
  });
});

describe("optOutPreview", () => {
  it("previews the button when the provider renders one, otherwise the stop-word line", () => {
    expect(optOutPreview({ supportsQuickReplyButtons: true }, true)).toEqual({ kind: "button", label: OPT_OUT_BUTTON.label, footer: OPT_OUT_FOOTER });
    expect(optOutPreview({ supportsQuickReplyButtons: false }, true)).toEqual({ kind: "line", text: OPT_OUT_LINE });
  });

  it("previews nothing while notices carry no opt-out, which is the current setting", () => {
    expect(optOutPreview({ supportsQuickReplyButtons: true }, false)).toBeNull();
    expect(optOutPreview({ supportsQuickReplyButtons: false })).toBeNull();
  });
});
