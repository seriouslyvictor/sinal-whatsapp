import { describe, expect, it } from "vitest";

import { RECENT_LIMIT, envioPanelDetail, envioPanelSections } from "@/lib/envio-panel-view";
import type { Campaign, CampaignStatusType } from "@/types/campaign";

function envio(
  id: string,
  status: CampaignStatusType,
  overrides: Partial<Pick<Campaign, "createdAt" | "totalContacts" | "deliveredCount" | "messageStats">> = {},
) {
  return {
    id,
    name: `Envio ${id}`,
    status,
    totalContacts: 10,
    sentCount: 4,
    deliveredCount: 3,
    skippedCount: 2,
    createdAt: "2026-10-04T13:05:00",
    ...overrides,
  };
}

describe("envioPanelSections", () => {
  it("puts in-flight Envios first, then drafts, then recent ones", () => {
    const sections = envioPanelSections([
      envio("done", "COMPLETED"),
      envio("draft", "DRAFT"),
      envio("paused", "PAUSED"),
      envio("running", "RUNNING"),
      envio("failed", "FAILED"),
    ]);

    expect(sections.map((s) => [s.title, s.envios.map((e) => e.id)])).toEqual([
      ["Em andamento", ["paused", "running"]],
      ["Para enviar", ["draft"]],
      ["Recentes", ["done", "failed"]],
    ]);
  });

  it("leaves out empty sections and caps the recent ones", () => {
    const finished = Array.from({ length: RECENT_LIMIT + 3 }, (_, i) => envio(String(i), "COMPLETED"));
    const sections = envioPanelSections(finished);

    expect(sections).toHaveLength(1);
    expect(sections[0].envios).toHaveLength(RECENT_LIMIT);
  });
});

describe("envioPanelDetail", () => {
  const now = new Date("2026-10-04T18:00:00");

  it("shows sending progress while in flight, ignoring skipped Recipients", () => {
    expect(envioPanelDetail(envio("a", "RUNNING"), now)).toBe("4 de 8 enviadas");
  });

  it("shows the Recipient count for a draft", () => {
    expect(envioPanelDetail(envio("a", "DRAFT"), now)).toBe("8 destinatários");
  });

  it("shows deliveries and the time for one created today", () => {
    expect(envioPanelDetail(envio("a", "COMPLETED"), now)).toBe("3 de 8 entregues · hoje, 13:05");
  });

  it("counts deliveries from the Mensagens when the list route sends them", () => {
    const messageStats = { READ: 2, DELIVERED: 2, QUEUED: 2, SKIPPED: 1 };
    expect(envioPanelDetail(envio("a", "COMPLETED", { totalContacts: 0, deliveredCount: 0, messageStats }), now)).toBe(
      "4 de 6 entregues · hoje, 13:05",
    );
  });

  it("shows the date for an older one", () => {
    expect(envioPanelDetail(envio("a", "COMPLETED", { createdAt: "2026-09-30T22:23:00" }), now)).toBe(
      "3 de 8 entregues · 30/09",
    );
  });
});
