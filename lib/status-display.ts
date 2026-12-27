/**
 * Maps Envio, Mensagem and Número de envio states to a StatusMark status plus its pt-BR label.
 * `campaignStatusDisplay("RUNNING")` -> { status: "running", label: "Em execução" }. Pure; client-safe.
 */

import type { StatusMarkStatus } from "@/components/react-bits/status-mark";
import { recipientStatusLabel } from "@/lib/envio-tracking-view";
import { CAMPAIGN_STATUS_CONFIG, type CampaignStatusType } from "@/types/campaign";
import type { RecipientStatus } from "@/types/envio-tracking";

/** Número de envio connection state; shared with the app shell's live state. */
export type NumberState = "checking" | "connected" | "disconnected" | "unknown";

/** WhatsApp-style delivery ticks: one grey, two grey, two blue. */
export type DeliveryTick = "sent" | "delivered" | "read";

export interface StatusDisplay {
  status: StatusMarkStatus;
  label: string;
  /** Set once a Message has left; the UI draws ticks instead of a StatusMark. */
  tick?: DeliveryTick;
}


const CAMPAIGN_MARK: Record<CampaignStatusType, StatusMarkStatus> = {
  DRAFT: "pending",
  PENDING: "pending",
  RUNNING: "running",
  PAUSED: "pending",
  COMPLETED: "done",
  CANCELLED: "cancelled",
  FAILED: "failed",
};

const MESSAGE_MARK: Record<RecipientStatus, StatusMarkStatus> = {
  PENDING: "pending",
  QUEUED: "pending",
  SENT: "done",
  DELIVERED: "done",
  READ: "done",
  FAILED: "failed",
  SKIPPED: "cancelled",
};

const NUMBER_MARK: Record<NumberState, StatusDisplay> = {
  connected: { status: "done", label: "Conectado" },
  disconnected: { status: "failed", label: "Desconectado" },
  unknown: { status: "pending", label: "Verificar" },
  checking: { status: "running", label: "Verificando" },
};

export function campaignStatusDisplay(status: CampaignStatusType): StatusDisplay {
  return { status: CAMPAIGN_MARK[status], label: CAMPAIGN_STATUS_CONFIG[status].label };
}

const MESSAGE_TICK: Partial<Record<RecipientStatus, DeliveryTick>> = {
  SENT: "sent",
  DELIVERED: "delivered",
  READ: "read",
};

export function messageStatusDisplay(status: RecipientStatus): StatusDisplay {
  const display: StatusDisplay = { status: MESSAGE_MARK[status], label: recipientStatusLabel(status) };
  const tick = MESSAGE_TICK[status];
  return tick ? { ...display, tick } : display;
}

export function numberStateDisplay(state: NumberState): StatusDisplay {
  return NUMBER_MARK[state];
}
