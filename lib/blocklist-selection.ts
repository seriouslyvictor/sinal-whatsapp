// Pure UI logic for the Não enviar para page: filtering, selection and copy.

export type SelectableRow = { id: string; phone: string; optedOut: boolean };

export type SelectionState = "none" | "some" | "all";

const digits = (value: string): string => value.replace(/\D/g, "");

/** Keeps rows whose number contains the typed digits; a blank query keeps all. */
export function filterRows<T extends { phone: string }>(rows: readonly T[], query: string): T[] {
  const wanted = digits(query);
  if (wanted === "") return [...rows];
  return rows.filter((row) => digits(row.phone).includes(wanted));
}

export function toggleId(selected: ReadonlySet<string>, id: string): Set<string> {
  const next = new Set(selected);
  if (!next.delete(id)) next.add(id);
  return next;
}

export function selectionState(selected: ReadonlySet<string>, visibleIds: readonly string[]): SelectionState {
  if (visibleIds.length === 0) return "none";
  const count = visibleIds.filter((id) => selected.has(id)).length;
  if (count === 0) return "none";
  return count === visibleIds.length ? "all" : "some";
}

/** Select-all acts on the visible rows only; hidden selections are kept but ignored (see visibleSelection). */
export function toggleAllVisible(selected: ReadonlySet<string>, visibleIds: readonly string[]): Set<string> {
  const next = new Set(selected);
  if (selectionState(selected, visibleIds) === "all") {
    visibleIds.forEach((id) => next.delete(id));
  } else {
    visibleIds.forEach((id) => next.add(id));
  }
  return next;
}

/** The selected rows the search shows; hidden ones never reach the bar or a removal. */
export function visibleSelection(selected: ReadonlySet<string>, visibleIds: readonly string[]): Set<string> {
  return new Set(visibleIds.filter((id) => selected.has(id)));
}

export function countOptOuts(rows: readonly SelectableRow[], selected: ReadonlySet<string>): number {
  return rows.filter((row) => selected.has(row.id) && row.optedOut).length;
}

/** Opt-out removals need a non-blank justification; staff-added ones do not. */
export function isJustificationValid(optOutCount: number, justification: string): boolean {
  return optOutCount === 0 || justification.trim() !== "";
}

export function importPreviewSummary(counts: {
  newCount: number;
  duplicateCount: number;
  invalidCount: number;
}): string {
  const { newCount, duplicateCount, invalidCount } = counts;
  return [
    `${newCount} ${newCount === 1 ? "novo" : "novos"}`,
    `${duplicateCount} já na lista`,
    `${invalidCount} ${invalidCount === 1 ? "inválido" : "inválidos"}`,
  ].join(" · ");
}

/** Raw values of the phone column with the row number staff see (header is row 1). Blank cells are skipped. */
export function buildImportPayload(
  data: readonly Record<string, string>[],
  phoneColumn: string,
): { rowNumber: number; value: string }[] {
  const out: { rowNumber: number; value: string }[] = [];
  data.forEach((row, index) => {
    const value = String(row[phoneColumn] ?? "").trim();
    if (value !== "") out.push({ rowNumber: index + 2, value });
  });
  return out;
}

export function removalToastTitle(count: number): string {
  return count === 1 ? "Número removido da lista" : `${count} números removidos da lista`;
}
