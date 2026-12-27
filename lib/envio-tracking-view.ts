import type { StatusDisplay } from "@/lib/status-display";
import type { CampaignStatusType } from "@/types/campaign";
import { formatPhoneForDisplay } from "@/lib/phone-validator";
import type { RecipientStatus } from "@/types/envio-tracking";

/** How many Recipients' messages the tracking page lets the operator page through. */
export const ENVIO_PREVIEW_COUNT = 5;

const MESSAGE_LABELS: Record<RecipientStatus, string> = {
  PENDING: "Na fila",
  QUEUED: "Na fila",
  SENT: "Enviada",
  DELIVERED: "Entregue",
  READ: "Lida",
  FAILED: "Não entregue",
  SKIPPED: "Não enviada",
};

export function recipientStatusLabel(status: RecipientStatus): string {
  return MESSAGE_LABELS[status];
}

/**
 * A Mensagem's situation as its Envio's state makes it true: once an Envio is Cancelada, a Mensagem
 * that never left was not sent, so it is Não enviada rather than Na fila.
 */
export function messageStatusInEnvio(status: RecipientStatus, envioStatus: CampaignStatusType): RecipientStatus {
  const neverLeft = status === "PENDING" || status === "QUEUED";
  return envioStatus === "CANCELLED" && neverLeft ? "SKIPPED" : status;
}

/** Why a Mensagem is Não enviada, for every skip reason the app produces (today only the Blocklist). */
export function skipReasonLabel(reason: string | null): string {
  switch (reason) {
    case "BLOCKLISTED":
      return "Pediu para não receber";
    default:
      return "Ficou fora do envio";
  }
}

/** The Motivo column: why a Mensagem failed, or was not sent; "—" when there is nothing to explain. */
export function messageReason(
  message: { status: RecipientStatus; errorMessage: string | null; skipReason: string | null },
  envioStatus: CampaignStatusType,
): string {
  if (message.status === "FAILED") return deliveryFailureReason(message.errorMessage);
  if (messageStatusInEnvio(message.status, envioStatus) === "SKIPPED") {
    return message.status === "SKIPPED" ? skipReasonLabel(message.skipReason) : "O envio foi cancelado antes de enviar";
  }
  return "—";
}

export function deliveryProgress(envio: { totalContacts: number; deliveredCount: number; skippedCount?: number }): number {
  const expected = Math.max(0, envio.totalContacts - (envio.skippedCount ?? 0));
  return expected === 0 ? 0 : Math.min(100, Math.round((envio.deliveredCount / expected) * 100));
}

/** Provider errors stay in the audit data; Operators see a reason they can act on. */
export function deliveryFailureReason(error: string | null): string {
  if (!error) return "Não foi possível confirmar a entrega desta mensagem.";
  if (/not connected|disconnect|connection|conectad|session|instance/i.test(error)) {
    return "O Número de envio estava desconectado. Reconecte-o para tentar novamente.";
  }
  if (/invalid.*(phone|number)|not.*whatsapp|não.*whatsapp|jid/i.test(error)) {
    return "O número não foi reconhecido no WhatsApp. Confira o número na Planilha.";
  }
  if (/timeout|timed out|fetch failed|network|ECONN/i.test(error)) {
    return "A comunicação foi interrompida antes de confirmar o envio.";
  }
  if (/429|limit|too many/i.test(error)) return "O Limite de envio foi atingido. Tente novamente mais tarde.";
  if (/401|403|unauthorized|forbidden/i.test(error)) return "O Número de envio precisa ser reconectado para autorizar o envio.";
  return "O WhatsApp não aceitou o envio. Confira o número e tente novamente.";
}

export function envioControlError(code?: string): string {
  switch (code) {
    case "sending_cap_exceeded": return "Este envio ultrapassa o Limite de envio disponível. Reduza os destinatários ou tente em outro dia.";
    case "no_pending_messages": return "Não há mensagens na fila para enviar.";
    case "campaign_not_found": return "Este envio não foi encontrado.";
    case "invalid_campaign_state": return "A situação do envio mudou. Confira o acompanhamento antes de tentar novamente.";
    default: return "Não foi possível atualizar o envio. Confira o Número de envio e tente novamente.";
  }
}

/** The Campos an Envio filled with a Shared Value (Mesmo valor para todos), in stored order; empty for older Envios. */
export function sharedValueEntries(stored: unknown): { campo: string; value: string }[] {
  if (!stored || typeof stored !== "object" || Array.isArray(stored)) return [];
  return Object.entries(stored).flatMap(([campo, value]) => (typeof value === "string" ? [{ campo, value }] : []));
}

type MessageStats = Partial<Record<RecipientStatus, number>>;

export interface DeliverySummary {
  /** Messages the Envio is meant to deliver: every Mensagem except the ones left out (Não enviada). */
  expected: number;
  /** Entregue or Lida: a Lida message was delivered first. */
  delivered: number;
  percent: number;
  /** Still Na fila (PENDING or QUEUED). */
  queued: number;
  /** Não enviada: left out of the Envio (SKIPPED), plus, once Cancelada, the Mensagens that never left. */
  skipped: number;
  /** "3 na fila · 20 entregues · 10 lidas": each Mensagem counted once, by its current situation; zeros left out. */
  statusLine: string;
}

const STATUS_LINE: { statuses: RecipientStatus[]; one: string; many: string }[] = [
  { statuses: ["PENDING", "QUEUED"], one: "na fila", many: "na fila" },
  { statuses: ["SENT"], one: "enviada", many: "enviadas" },
  { statuses: ["DELIVERED"], one: "entregue", many: "entregues" },
  { statuses: ["READ"], one: "lida", many: "lidas" },
  { statuses: ["FAILED"], one: "não entregue", many: "não entregues" },
  { statuses: ["SKIPPED"], one: "não enviada", many: "não enviadas" },
];

/**
 * The tracking page's answer to "did it arrive?", counted from the Messages
 * themselves (messageStats) rather than the Campaign's stored counters, so the
 * summary always agrees with the Destinatários table.
 */
export function deliverySummary(stats: MessageStats, envioStatus?: CampaignStatusType): DeliverySummary {
  const count = (status: RecipientStatus): number => stats[status] ?? 0;
  const total = (Object.keys(stats) as RecipientStatus[]).reduce((sum, status) => sum + count(status), 0);
  const expected = Math.max(0, total - count("SKIPPED"));
  const delivered = count("DELIVERED") + count("READ");
  const queued = count("PENDING") + count("QUEUED");
  const cancelled = envioStatus === "CANCELLED";
  const statusLine = STATUS_LINE.flatMap(({ statuses, one, many }) => {
    if (cancelled && statuses.includes("PENDING")) return [];
    const n = statuses.reduce((sum, status) => sum + count(status), 0) + (cancelled && statuses.includes("SKIPPED") ? queued : 0);
    return n === 0 ? [] : [`${n} ${n === 1 ? one : many}`];
  }).join(" · ");
  return {
    expected,
    delivered,
    percent: expected === 0 ? 0 : Math.min(100, Math.round((delivered / expected) * 100)),
    queued,
    skipped: count("SKIPPED") + (cancelled ? queued : 0),
    statusLine,
  };
}

type Delivery = Pick<DeliverySummary, "delivered" | "expected">;

/**
 * What fell short of a full delivery, in the glossary's words: "4 não entregues · 2 não enviadas".
 * Null when every Mensagem the Envio was meant to deliver arrived and none was left out.
 */
export function shortfallLine(delivery: Delivery & { skipped: number }, options: { skipped?: boolean } = {}): string | null {
  const notDelivered = Math.max(0, delivery.expected - delivery.delivered);
  const parts = [
    ...(notDelivered > 0 ? [`${notDelivered} ${notDelivered === 1 ? "não entregue" : "não entregues"}`] : []),
    ...(options.skipped !== false && delivery.skipped > 0 ? [`${delivery.skipped} ${delivery.skipped === 1 ? "não enviada" : "não enviadas"}`] : []),
  ];
  return parts.length > 0 ? parts.join(" · ") : null;
}

/** A Concluída Envio with failures or Não enviadas is partial: it stays Concluída, but is flagged. */
export function isPartialCompletion(status: CampaignStatusType, delivery: Delivery & { skipped: number }): boolean {
  return status === "COMPLETED" && shortfallLine(delivery) !== null;
}

export type DeliveryTone = "progress" | "complete" | "partial";

/** Tailwind class for the progress bar's indicator, by tone. */
export const TONE_INDICATOR_CLASS: Record<DeliveryTone, string | undefined> = {
  progress: undefined,
  complete: "bg-success",
  partial: "bg-warning",
};

/** The progress bar's colour: the brand colour while it moves, green for a full delivery, amber for a partial Concluída. */
export function deliveryTone(status: CampaignStatusType, delivery: Delivery & { skipped: number }): DeliveryTone {
  if (isPartialCompletion(status, delivery)) return "partial";
  return delivery.expected > 0 && delivery.delivered >= delivery.expected && delivery.skipped === 0 ? "complete" : "progress";
}

/** An Envio that has not started shows no delivery counters: nothing was sent yet. */
export function isNotStarted(status: CampaignStatusType): boolean {
  return status === "DRAFT" || status === "PENDING";
}

/** "18 de 32 mensagens entregues", with the singular for one. */
export function deliveredSentence({ delivered, expected }: Pick<DeliverySummary, "delivered" | "expected">): string {
  return `${delivered} de ${expected} ${expected === 1 ? "mensagem entregue" : "mensagens entregues"}`;
}

/**
 * The Envio's status as the tracking page shows it. An Envio stored as
 * Concluída while any Mensagem is still Na fila is not finished, so it never
 * reads as Concluída.
 */
export function honestStatusDisplay(
  status: CampaignStatusType,
  stats: MessageStats,
  display: StatusDisplay,
): StatusDisplay {
  if (status === "COMPLETED" && deliverySummary(stats).queued > 0) {
    return { status: "pending", label: "Ainda há mensagens na fila" };
  }
  return display;
}

export interface StartRefusalExplanation {
  title: string;
  body: string;
  action?: { href: string; label: string };
}

/**
 * Why an Envio did not start, and what to do next, for a DRAFT the Operator
 * tried to send. Codes come from POST /api/campaigns/[id]/start; an unknown
 * code gets the general explanation, and no code (nothing was tried yet) a neutral one. The server's own message is never
 * shown: it is written for logs.
 */
export function startRefusalExplanation(code: string | null | undefined): StartRefusalExplanation {
  switch (code) {
    case "number_not_ready":
      return {
        title: "O envio não começou: o Número de envio está desconectado",
        body: "Nada foi enviado. O envio ficou salvo como Rascunho. Conecte o Número de envio e depois clique em Enviar aqui.",
        action: { href: "/sender-number", label: "Conectar o Número de envio" },
      };
    case "sending_cap_exceeded":
      return {
        title: "O envio não começou: passa do Limite de envio de hoje",
        body: "Nada foi enviado. O envio ficou salvo como Rascunho. Envie em outro dia, ou divida a Planilha em envios menores.",
      };
    case "no_pending_messages":
      return {
        title: "O envio não começou: não há mensagens na fila",
        body: "Todos os Destinatários deste envio já receberam a mensagem ou ficaram fora do envio.",
      };
    case "invalid_campaign_state":
      return {
        title: "A situação do envio mudou",
        body: "Confira a situação abaixo antes de tentar de novo.",
      };
    case null:
    case undefined:
      return {
        title: "O envio ainda não começou",
        body: "Nada foi enviado. Confira as mensagens abaixo e clique em Enviar quando estiver pronto.",
      };
    default:
      return {
        title: "O envio não começou",
        body: "Nada foi enviado. O envio ficou salvo como Rascunho. Confira o Número de envio e clique em Enviar aqui.",
        action: { href: "/sender-number", label: "Abrir o Número de envio" },
      };
  }
}

/**
 * A Destinatário's stored number written for people: "+55 11 98765-4300", or
 * "+55 11 3456-7890" for a number without the 9. Anything else stays as stored.
 */
export function recipientPhoneDisplay(phone: string): string {
  const digits = phone.replace(/\D/g, "");
  if (digits.length === 13 && digits.startsWith("55")) return formatPhoneForDisplay(digits);
  if (digits.length === 12 && digits.startsWith("55")) {
    return `+55 ${digits.slice(2, 4)} ${digits.slice(4, 8)}-${digits.slice(8)}`;
  }
  return phone;
}

/** A Falhou Envio's Mensagens that failed, by whether sending them again can work. */
export interface FailureBreakdown {
  /** Failed, and a new try can still succeed. */
  retryable: number;
  /** Número sem WhatsApp: the number cannot receive messages, so a retry never works. */
  unreachable: number;
  /** The send may have reached the Destinatário; it is never sent again. */
  unconfirmed: number;
}

export interface FailedEnvioNextStep {
  /** Offer Tentar novamente: something is left that can succeed. */
  canRetry: boolean;
  /** How many Mensagens a retry would send. */
  retryCount: number;
  title: string;
  body: string;
  /** Offer Novo envio com este Modelo as the way forward. */
  offerNovoEnvio: boolean;
}

/**
 * What a Falhou Envio tells the Operator, and whether Tentar novamente is offered. A retry sends the
 * Mensagens still Na fila plus the ones that failed in a way that can change: never the numbers
 * without WhatsApp, and never a send that may already have arrived.
 */
export function failedEnvioNextStep(input: FailureBreakdown & { queued: number }): FailedEnvioNextStep {
  const retryCount = input.queued + input.retryable;
  const unreachable = input.unreachable > 0
    ? "Número sem WhatsApp: corrija esses números na Planilha. Eles não recebem mensagens, então tentar de novo não resolve."
    : null;
  const unconfirmed = input.unconfirmed > 0
    ? "Não foi possível confirmar a entrega de algumas mensagens: o Destinatário pode ter recebido. Confira com ele antes de enviar de novo."
    : null;
  if (retryCount > 0) {
    return {
      canRetry: true,
      retryCount,
      title: "O envio parou antes de terminar",
      body: [
        `${retryCount === 1 ? "1 mensagem pode" : `${retryCount} mensagens podem`} ser enviada${retryCount === 1 ? "" : "s"} de novo.`,
        unreachable,
        unconfirmed,
      ].filter(Boolean).join(" "),
      offerNovoEnvio: false,
    };
  }
  const reasons = [unreachable, unconfirmed].filter(Boolean);
  return {
    canRetry: false,
    retryCount: 0,
    title: input.unreachable > 0 && input.unconfirmed === 0 ? "Número sem WhatsApp" : "Não há o que enviar de novo",
    body: reasons.length > 0
      ? `${reasons.join(" ")} Faça um novo envio com a Planilha corrigida.`
      : "Nenhuma mensagem deste envio pode ser enviada de novo. Faça um novo envio com a Planilha corrigida.",
    offerNovoEnvio: true,
  };
}
