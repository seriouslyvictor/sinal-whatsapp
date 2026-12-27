// API contract for managing the Não enviar para list.

/** One row of the Não enviar para table, as the browser receives it. */
export type BlocklistRow = {
  id: string;
  /** Display format, e.g. "+55 11 98765-4321". */
  phone: string;
  /** "dd/mm/aaaa hh:mm" in São Paulo time. */
  addedAt: string;
  /** How the number got on the list, in pt-BR. */
  source: string;
  /** The Recipient asked not to receive (OPT_OUT_*); removing it needs a justification. */
  optedOut: boolean;
  /** Motivo given when staff included it, if any. */
  reason: string | null;
};

/** GET /api/blocklist → 200 */
export type BlocklistListResponse = { rows: BlocklistRow[] };

/** POST /api/blocklist body */
export type IncludeNumberRequest = { phone: string; reason?: string };

/**
 * POST /api/blocklist →
 *   201 { status: "added", row }
 *   200 { status: "duplicate", row }   (already on the list — not an error)
 *   422 { status: "invalid", error }   (pt-BR message from the phone validator)
 *   400 { error }                      (malformed body)
 */
export type IncludeNumberResponse =
  | { status: "added"; row: BlocklistRow }
  | { status: "duplicate"; row: BlocklistRow }
  | { status: "invalid"; error: string };

/**
 * POST /api/blocklist/import body. The browser parses the spreadsheet and
 * detects the phone column (as the Envio wizard does), then sends the raw
 * values of that column. `rowNumber` is the spreadsheet row shown to staff.
 * dryRun: true previews without writing anything.
 */
export type ImportNumbersRequest = {
  phones: { rowNumber: number; value: string }[];
  dryRun: boolean;
};

export type ImportInvalidRow = { rowNumber: number; value: string; error: string };

/**
 * POST /api/blocklist/import → 200. Counts are by distinct phone: a number
 * repeated inside the file counts once. On a real run, `added` are the rows
 * just written (source MANUAL, "Incluído pela equipe").
 */
export type ImportNumbersResponse = {
  newCount: number;
  duplicateCount: number;
  invalid: ImportInvalidRow[];
  added: BlocklistRow[];
};

/** POST /api/blocklist/remove body. */
export type RemoveNumbersRequest = { ids: string[]; justification?: string };

/**
 * POST /api/blocklist/remove →
 *   200 { removed, removedIds }
 *   422 { code: "justification_required", optOutCount, error }  (any opt-out in ids and no non-blank justification; nothing removed)
 *   400 { error }  (malformed body / empty ids)
 * Ids no longer on the list are skipped silently (already removed).
 */
export type RemoveNumbersResponse =
  | { removed: number; removedIds: string[] }
  | { code: "justification_required"; optOutCount: number; error: string };
