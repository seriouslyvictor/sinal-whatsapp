/**
 * What staff see about the Messaging Provider's Connection Type, and the
 * Template warnings that follow from it. Pure and client-safe: no server imports.
 */

import type { DailyLimit } from "@/lib/daily-limit";
import type { ConnectionType, MessageSenderCapabilities } from "@/lib/message-sender";
import { CAMPO_TOKEN, extractCampos } from "@/lib/template-rules";

export type ConnectionTypeView = {
  connectionType: ConnectionType;
  label: string;
  interval: string;
  dailyLimit: string;
  buttons: string;
  approval: string;
  /** Why this Connection Type can cost the organization its number; null when it is WhatsApp's own API. */
  risk: string | null;
  staffNote: string | null;
};

export type TemplateWarning = { code: "no_variable" | "link"; message: string };

const LABELS: Record<ConnectionType, string> = {
  whatsapp_web: "WhatsApp Web (aparelho conectado)",
  official_api: "API oficial do WhatsApp",
};

// Only a WhatsApp Web link carries this risk: WhatsApp doesn't support sending through one.
const RISK = "Esta conexão não é a API oficial do WhatsApp. O WhatsApp pode restringir ou banir o número, mesmo com os limites deste aplicativo. Use um número que a organização possa perder.";
const STAFF_NOTE = "Peça aos Destinatários que salvem este número e respondam a primeira mensagem: isso reduz o risco de bloqueio.";

function seconds(count: number): string {
  return `${count} ${count === 1 ? "segundo" : "segundos"}`;
}

function describeDailyLimit({ ceiling, limit, warmUp }: DailyLimit): string {
  if (!warmUp) return `${ceiling} envios`;
  const endsOn = `${String(warmUp.endsOn.getDate()).padStart(2, "0")}/${String(warmUp.endsOn.getMonth() + 1).padStart(2, "0")}`;
  return `${ceiling} envios (hoje: ${limit}, número em aquecimento até ${endsOn})`;
}

export function describeConnectionType(
  capabilities: Pick<MessageSenderCapabilities, "connectionType" | "pacing" | "supportsQuickReplyButtons" | "approvalMode">,
  dailyLimit: DailyLimit,
): ConnectionTypeView {
  const { pacing } = capabilities;
  const unofficial = capabilities.connectionType === "whatsapp_web";
  const interval =
    pacing.minGapSeconds === pacing.maxGapSeconds
      ? seconds(pacing.minGapSeconds)
      : `${pacing.minGapSeconds} a ${seconds(pacing.maxGapSeconds)}, de propósito, para proteger o número.`;
  return {
    connectionType: capabilities.connectionType,
    label: LABELS[capabilities.connectionType],
    interval,
    dailyLimit: describeDailyLimit(dailyLimit),
    buttons: capabilities.supportsQuickReplyButtons ? "Disponíveis" : "Não disponíveis neste tipo de conexão",
    approval: capabilities.approvalMode === "simulated" ? "Feita pelo próprio aplicativo (teste)" : "Feita pelo WhatsApp",
    risk: unofficial ? RISK : null,
    staffNote: unofficial ? STAFF_NOTE : null,
  };
}

// http(s)://, www., or a bare domain ending in a common TLD (curso.com.br, bit.ly). A known-TLD
// list, not any letters, so "edital.pdf", "Sr.Silva" and a missing space after a full stop pass.
const LINK = /https?:\/\/|\bwww\.|\b[a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:com|net|org|br|edu|gov|io|me|info|app|dev|co|ly|gl|site|online|link)\b/i;

export function templateWarnings(body: string, connectionType: ConnectionType | null): TemplateWarning[] {
  if (connectionType !== "whatsapp_web" || !body.trim()) return [];
  const warnings: TemplateWarning[] = [];
  if (extractCampos(body).length === 0) {
    warnings.push({ code: "no_variable", message: "Inclua o nome do Destinatário ({{nome}}) para que cada aviso seja diferente" });
  }
  if (LINK.test(body.replace(CAMPO_TOKEN, ""))) {
    warnings.push({ code: "link", message: "Links aumentam o risco de bloqueio neste tipo de conexão" });
  }
  return warnings;
}
