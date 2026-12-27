/**
 * Pure view logic for the Painel: the four numbers of the day, in the glossary's
 * words. `painelTiles(stats)` -> [{ label: "Enviadas hoje", value: "12", detail: "Ontem: 30" }, ...].
 * Client-safe and unit-tested.
 */

import type { DashboardStats } from "@/types/dashboard-stats";

export type PainelTile = { label: string; value: string; detail: string };

const count = (n: number): string => n.toLocaleString("pt-BR");

export function painelTiles(stats: DashboardStats): PainelTile[] {
  const ofSent = (rate: number): string => (stats.sent.total > 0 ? `${rate}% das enviadas` : "Nenhuma enviada ainda");
  return [
    {
      label: "Enviadas hoje",
      value: count(stats.sent.total),
      // A plain fact, not a verdict: more or fewer sent is neither good nor bad.
      detail: stats.comparison ? `Ontem: ${count(stats.comparison.yesterdayTotal)}` : "Desde a meia-noite",
    },
    { label: "Entregues", value: count(stats.delivered.total), detail: ofSent(stats.delivered.rate) },
    { label: "Lidas", value: count(stats.read.total), detail: ofSent(stats.read.rate) },
    { label: "Não entregues", value: count(stats.failed.total), detail: ofSent(stats.failed.rate) },
  ];
}
