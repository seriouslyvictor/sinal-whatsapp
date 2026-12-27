import { describe, expect, it } from "vitest";

import { toBlocklistRows } from "./blocklist-view";

describe("the Não enviar para list", () => {
  it("shows each number with its date in São Paulo time and how it got there, newest first", () => {
    const rows = toBlocklistRows([
      { id: "a", phone: "5511987654321", source: "OPT_OUT_KEYWORD", addedAt: new Date("2026-10-01T02:30:00Z"), reason: null },
      { id: "b", phone: "5511912345678", source: "OPT_OUT_BUTTON", addedAt: new Date("2026-10-02T13:05:00Z"), reason: null },
      { id: "c", phone: "5521998887777", source: "MANUAL", addedAt: new Date("2026-09-15T12:00:00Z"), reason: "Pediu na secretaria" },
    ]);

    expect(rows).toEqual([
      { id: "b", phone: "+55 11 91234-5678", addedAt: "02/10/2026 10:05", source: "Pediu para não receber: tocou em “Não quero receber avisos”", optedOut: true, reason: null },
      { id: "a", phone: "+55 11 98765-4321", addedAt: "30/09/2026 23:30", source: "Pediu para não receber: respondeu SAIR, PARAR, CANCELAR, STOP", optedOut: true, reason: null },
      { id: "c", phone: "+55 21 99888-7777", addedAt: "15/09/2026 09:00", source: "Incluído pela equipe", optedOut: false, reason: "Pediu na secretaria" },
    ]);
  });
});
