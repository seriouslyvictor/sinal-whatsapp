import { describe, expect, it } from "vitest";

import { painelTiles } from "@/lib/painel-view";
import type { DashboardStats } from "@/types/dashboard-stats";

const stats: DashboardStats = {
  sent: { label: "Enviadas Hoje", total: 1200, rate: 0 },
  delivered: { label: "Entregues", total: 1100, rate: 92 },
  read: { label: "Lidas", total: 600, rate: 50 },
  failed: { label: "Falhadas", total: 12, rate: 1 },
  comparison: { yesterdayTotal: 3000, changePercent: -60, trend: "down" },
};

describe("painelTiles", () => {
  it("names the day's numbers with the glossary's words", () => {
    expect(painelTiles(stats)).toEqual([
      { label: "Enviadas hoje", value: "1.200", detail: "Ontem: 3.000" },
      { label: "Entregues", value: "1.100", detail: "92% das enviadas" },
      { label: "Lidas", value: "600", detail: "50% das enviadas" },
      { label: "Não entregues", value: "12", detail: "1% das enviadas" },
    ]);
  });

  it("does not show 0% rates before anything was sent", () => {
    const empty = { ...stats, sent: { ...stats.sent, total: 0 }, comparison: null };
    const tiles = painelTiles(empty);
    expect(tiles[0].detail).toBe("Desde a meia-noite");
    expect(tiles.slice(1).map((tile) => tile.detail)).toEqual(Array(3).fill("Nenhuma enviada ainda"));
  });
});
