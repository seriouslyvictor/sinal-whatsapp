/**
 * Pure view logic for the Envios list: the delivery answer each row gives and
 * the Status filter's options. Client-safe; labels come from the same config
 * as the status badges, so the filter and the rows always say the same word.
 */

import { deliverySummary, deliveryTone, isNotStarted, shortfallLine, type DeliveryTone } from "@/lib/envio-tracking-view";
import { campaignStatusDisplay } from "@/lib/status-display";
import type { Campaign, CampaignStatusType } from "@/types/campaign";

export type EnvioListDelivery =
  /** Not started yet: how many Destinatários it will go to. No delivery counters. */
  | { kind: "not-started"; text: string }
  /** Started: "28 de 32 entregues" with the share for the progress bar and its colour. */
  | { kind: "delivery"; text: string; percent: number; tone: DeliveryTone }
  /** The stored counters say nothing to deliver; the detail page has the per-Mensagem truth. */
  | { kind: "unknown"; text: string };

type ListEnvio = Pick<Campaign, "status" | "totalContacts" | "deliveredCount" | "sentCount" | "skippedCount" | "_count" | "messageStats">;

function plural(count: number, one: string, many: string): string {
  return `${count} ${count === 1 ? one : many}`;
}

/** The Mensagens themselves are the truth when the route sends them, as on the Envio's own screen. */
function counts(envio: ListEnvio): { delivered: number; expected: number; skipped: number; unsent: number } {
  if (envio.messageStats && Object.keys(envio.messageStats).length > 0) {
    const summary = deliverySummary(envio.messageStats, envio.status);
    if (summary.expected > 0) {
      const left = envio.status === "CANCELLED" ? summary.queued : 0;
      return { delivered: summary.delivered, expected: summary.expected, skipped: summary.skipped - left, unsent: left };
    }
  }
  const expected = Math.max(0, envio.totalContacts - envio.skippedCount);
  const unsent = envio.status === "CANCELLED" ? Math.max(0, expected - (envio.sentCount ?? 0)) : 0;
  return { delivered: envio.deliveredCount, expected, skipped: envio.skippedCount, unsent };
}

/**
 * The list's answer to "what happened to my notice", worded to be true for the Envio's state.
 * Uses the same counters and the same expected total (Destinatários minus Não enviadas) as the
 * Envio's own screen; never fills a gap.
 */
export function envioListDelivery(envio: ListEnvio): EnvioListDelivery {
  const messages = envio._count?.messages ?? 0;

  if (isNotStarted(envio.status)) {
    const recipients = envio.totalContacts > 0 ? envio.totalContacts : messages;
    return { kind: "not-started", text: `Ainda não enviado · ${plural(recipients, "destinatário", "destinatários")}` };
  }

  const { delivered, expected, skipped, unsent } = counts(envio);
  if (expected === 0) {
    return messages > 0
      ? { kind: "unknown", text: "Abra o envio para ver a entrega" }
      : { kind: "unknown", text: "Nenhuma mensagem para entregar" };
  }

  const percent = Math.min(100, Math.round((delivered / expected) * 100));
  const tone = deliveryTone(envio.status, { delivered, expected, skipped });
  const entregues = delivered === 1 ? "entregue" : "entregues";
  const notSent = unsent > 0 ? [plural(unsent, "não enviada", "não enviadas")] : [];

  let text: string;
  if (envio.status === "COMPLETED" && tone === "partial") {
    // "26 de 30 · 4 não entregues": the Envio stays Concluída, but a partial one says so on the list.
    const shortfall = shortfallLine({ delivered, expected, skipped });
    text = delivered < expected ? `${delivered} de ${expected} · ${shortfall}` : `${delivered} de ${expected} ${entregues} · ${shortfall}`;
  } else {
    text = [`${delivered} de ${expected} ${entregues}`, ...notSent].join(" · ");
  }
  return { kind: "delivery", text, percent, tone };
}

/** Statuses an Operator meets on the list, in the order they matter. PENDING lasts a moment, so it has no option. */
const FILTER_STATUSES: CampaignStatusType[] = ["RUNNING", "PAUSED", "COMPLETED", "DRAFT", "CANCELLED", "FAILED"];

export const ALL_STATUSES = "ALL";

export function envioStatusFilterOptions(): Array<{ value: string; label: string }> {
  return [
    { value: ALL_STATUSES, label: "Todos os status" },
    ...FILTER_STATUSES.map((status) => ({ value: status, label: campaignStatusDisplay(status).label })),
  ];
}

export function envioStatusLabel(value: string): string | null {
  return FILTER_STATUSES.includes(value as CampaignStatusType)
    ? campaignStatusDisplay(value as CampaignStatusType).label
    : null;
}

/** Envios that wait on the Operator: a Rascunho to send, a Pausada to continue, a Falhou to retry, a Pendente to start. */
export const NEEDS_ACTION_STATUSES: CampaignStatusType[] = ["DRAFT", "PAUSED", "FAILED", "PENDING"];

export function envioNeedsAction(status: CampaignStatusType): boolean {
  return NEEDS_ACTION_STATUSES.includes(status);
}

/** One line saying what the Operator can do; null for Envios that need nothing. */
const ACTION_HINTS: Partial<Record<CampaignStatusType, string>> = {
  DRAFT: "Rascunho: confira e envie",
  PAUSED: "Pausada: continue o envio",
  FAILED: "Falhou: veja o que houve e tente de novo",
  PENDING: "Pendente: aguarde o envio começar ou abra para acompanhar",
};

export function envioActionHint(status: CampaignStatusType): string | null {
  return ACTION_HINTS[status] ?? null;
}

export type EnvioGroup<T> = { key: "needs-action" | "history"; title: string; envios: T[] };

/**
 * Splits one page of Envios into "Precisa de você" and "Histórico", keeping order inside each.
 * The list route already orders needs-action first across all pages, so a page holds at most
 * one boundary and headings stay consistent from page to page. Empty groups are left out.
 */
export function groupEnvios<T extends { status: CampaignStatusType }>(envios: readonly T[]): Array<EnvioGroup<T>> {
  const groups: Array<EnvioGroup<T>> = [
    { key: "needs-action", title: "Precisa de você", envios: envios.filter((e) => envioNeedsAction(e.status)) },
    { key: "history", title: "Histórico", envios: envios.filter((e) => !envioNeedsAction(e.status)) },
  ];
  return groups.filter((group) => group.envios.length > 0);
}
