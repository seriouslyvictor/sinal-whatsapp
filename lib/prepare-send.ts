/**
 * The pure core of send preparation: who gets a Modelo's message and what it
 * says. Client-safe: lib/send-preparation.ts runs it on the server with the
 * database around it, and the demo runs it in the browser.
 */

import { RECIPIENT_WITHOUT_WHATSAPP } from "@/lib/message-sender";
import { phoneIssue } from "@/lib/phone-issue";
import { validatePhone } from "@/lib/phone-validator";
import { CAMPO_TOKEN, extractCampos } from "@/lib/template-rules";
import type {
  ColumnMapping,
  ContactRow,
  ProblemReason,
  ProblemRow,
  ReadyRecipient,
  SendPreparation,
  SharedValues,
} from "@/types/envio";

export const PREVIEW_COUNT = 3;

export type PrepareSendInput = {
  template: { body: string };
  rows: ContactRow[];
  phoneColumn: string;
  columnMapping: ColumnMapping;
  /** Campo → its value for every Recipient; wins over a column mapped to the same Campo. */
  sharedValues?: SharedValues;
  /** Normalized phones on the Blocklist. */
  blockedPhones: ReadonlySet<string>;
  /** Normalized phones the provider says have no WhatsApp; empty when it could not check. */
  withoutWhatsApp?: ReadonlySet<string>;
  sendingCap: { perCampaign: number; remainingToday: number };
};

export function fillCampos(body: string, values: Record<string, string>): string {
  return body.replace(CAMPO_TOKEN, (token, raw: string) => values[raw.trim()] ?? token);
}

function capMessage({ perCampaign, remainingToday }: PrepareSendInput["sendingCap"]): string {
  return remainingToday < perCampaign
    ? `Passa do Limite de envio (restam ${remainingToday} hoje)`
    : `Passa do Limite de envio (${perCampaign} por envio)`;
}

export function prepareSend(input: PrepareSendInput): SendPreparation {
  const { template, rows, phoneColumn, columnMapping, sharedValues = {}, blockedPhones, withoutWhatsApp = new Set(), sendingCap } = input;
  const campos = extractCampos(template.body);
  const capacity = Math.max(0, Math.min(sendingCap.perCampaign, sendingCap.remainingToday));

  const ready: ReadyRecipient[] = [];
  const problems: ProblemRow[] = [];
  const seen = new Set<string>();

  rows.forEach((row, rowIndex) => {
    const rawPhone = row[phoneColumn] ?? "";
    const problem = (
      reason: ProblemReason,
      message: string,
      extra: Partial<ProblemRow> = {},
    ) => problems.push({ rowIndex, rawPhone, reason, message, ...extra });

    const validation = validatePhone(rawPhone);
    if (!validation.isValid) {
      return problem("INVALID_PHONE", `Telefone inválido: ${phoneIssue(rawPhone) ?? "confira o número"}`);
    }
    const phone = validation.normalized;

    if (blockedPhones.has(phone)) {
      return problem("BLOCKLISTED", "Está na lista Não enviar para");
    }

    if (withoutWhatsApp.has(phone)) {
      return problem("NO_WHATSAPP", RECIPIENT_WITHOUT_WHATSAPP);
    }

    const values: Record<string, string> = {};
    const missing: string[] = [];
    for (const campo of campos) {
      const shared = sharedValues[campo]?.trim();
      const column = columnMapping[campo];
      const value = shared || (column === undefined ? "" : (row[column] ?? "").trim());
      if (value) values[campo] = value;
      else missing.push(campo);
    }
    if (missing.length > 0) {
      return problem("MISSING_VARIABLE_VALUE", `Falta preencher: ${missing.join(", ")}`, {
        missingVariables: missing,
      });
    }

    // Only a row that is going out claims its number, so a later good row
    // still reaches someone whose first row was unusable.
    if (seen.has(phone)) {
      return problem("DUPLICATE", "Número repetido na planilha, a mensagem vai uma vez só");
    }
    seen.add(phone);

    if (ready.length >= capacity) {
      return problem("OVER_SENDING_CAP", capMessage(sendingCap));
    }

    ready.push({ rowIndex, phone, values, renderedText: fillCampos(template.body, values) });
  });

  return {
    previews: ready.slice(0, PREVIEW_COUNT),
    ready,
    problems,
    counts: { total: rows.length, ready: ready.length, problems: problems.length },
    sendingCap,
  };
}
