/**
 * Pure view logic for the Envios panel beside the rail: which Envios it shows
 * and how each row reads. Client-safe and unit-tested.
 */

import { deliverySummary } from "@/lib/envio-tracking-view";
import type { Campaign, CampaignStatusType } from "@/types/campaign";

type PanelEnvio = Pick<
  Campaign,
  "id" | "name" | "status" | "totalContacts" | "deliveredCount" | "sentCount" | "skippedCount" | "createdAt"
> & Partial<Pick<Campaign, "messageStats">>;

export type EnvioPanelSection<T> = { title: string; envios: T[] };

const IN_FLIGHT: CampaignStatusType[] = ["RUNNING", "PAUSED", "PENDING"];

/** Recent rows shown under the live ones; the full list is one click away. */
export const RECENT_LIMIT = 8;

/** In flight first, then drafts waiting to be sent, then the latest finished ones. */
export function envioPanelSections<T extends PanelEnvio>(envios: readonly T[]): EnvioPanelSection<T>[] {
  const sections: EnvioPanelSection<T>[] = [
    { title: "Em andamento", envios: envios.filter((e) => IN_FLIGHT.includes(e.status)) },
    { title: "Para enviar", envios: envios.filter((e) => e.status === "DRAFT") },
    {
      title: "Recentes",
      envios: envios
        .filter((e) => !IN_FLIGHT.includes(e.status) && e.status !== "DRAFT")
        .slice(0, RECENT_LIMIT),
    },
  ];
  return sections.filter((section) => section.envios.length > 0);
}

/** The row's second line: progress while it matters, otherwise when it was created. */
export function envioPanelDetail(envio: PanelEnvio, now: Date = new Date()): string {
  const expected = Math.max(0, envio.totalContacts - envio.skippedCount);
  if (IN_FLIGHT.includes(envio.status)) return `${envio.sentCount} de ${expected} enviadas`;
  if (envio.status === "DRAFT") return `${expected} ${expected === 1 ? "destinatário" : "destinatários"}`;
  const created = new Date(envio.createdAt);
  const sameDay = created.toDateString() === now.toDateString();
  const when = sameDay
    ? `hoje, ${created.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}`
    : created.toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" });
  // The Mensagens themselves are the truth when the list route sends them, as on the Envio's own screen.
  const fromMessages = envio.messageStats && Object.keys(envio.messageStats).length > 0 ? deliverySummary(envio.messageStats) : null;
  const delivered = fromMessages ? fromMessages.delivered : envio.deliveredCount;
  const total = fromMessages ? fromMessages.expected : expected;
  return `${delivered} de ${total} entregues · ${when}`;
}
