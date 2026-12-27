import type { BlocklistSource } from "@prisma/client";

import { formatPhoneForDisplay } from "@/lib/phone-validator";
import { OPT_OUT_BUTTON, STOP_WORDS } from "@/lib/opt-out";
import type { BlocklistRow } from "@/types/blocklist";

export type { BlocklistRow };

export type BlocklistEntry = {
  id: string;
  phone: string;
  source: BlocklistSource;
  addedAt: Date;
  reason: string | null;
};

const SOURCE_LABELS: Record<BlocklistSource, string> = {
  OPT_OUT_BUTTON: `Pediu para não receber: tocou em “${OPT_OUT_BUTTON.label}”`,
  OPT_OUT_KEYWORD: `Pediu para não receber: respondeu ${STOP_WORDS.join(", ")}`,
  MANUAL: "Incluído pela equipe",
};

const dateTime = new Intl.DateTimeFormat("pt-BR", {
  timeZone: "America/Sao_Paulo",
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
});

/** The Recipient asked not to receive; only staff-added numbers are not opt-outs. */
export function isOptOut(source: BlocklistSource): boolean {
  return source !== "MANUAL";
}

export function toBlocklistRow(entry: BlocklistEntry): BlocklistRow {
  return {
    id: entry.id,
    phone: formatPhoneForDisplay(entry.phone),
    addedAt: dateTime.format(entry.addedAt).replace(",", ""),
    source: SOURCE_LABELS[entry.source],
    optedOut: isOptOut(entry.source),
    reason: entry.reason,
  };
}

/** The "Não enviar para" list, newest first. */
export function toBlocklistRows(entries: readonly BlocklistEntry[]): BlocklistRow[] {
  return [...entries].sort((a, b) => b.addedAt.getTime() - a.addedAt.getTime()).map(toBlocklistRow);
}
