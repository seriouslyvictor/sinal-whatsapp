/**
 * The rule for a Shared Value (Mesmo valor para todos): short and on one line,
 * so a Campo can't carry a paragraph of free text to every Recipient.
 * Client-safe: the wizard and send preparation apply the same rule.
 *
 * The same Envio must send through the Meta adapter (docs/architecture.md). Meta publishes
 * no per-parameter length (checked 2026-11-13 against its Template components
 * docs), only the 1,024-character body, and its API refuses parameter text with
 * "new-line/tab characters or more than 4 consecutive spaces". 100 characters
 * fits a date, a time or a place name.
 */

import type { SharedValues } from "@/types/envio";

export const SHARED_VALUE_MAX_LENGTH = 100;

/** Why this value can't be a Shared Value, in pt-BR, or null when it can. */
export function sharedValueProblem(value: string): string | null {
  // Line breaks count even at the ends: the rule refuses them, not trims them.
  if (/[\r\n\t]/.test(value)) return "Escreva em uma linha só, sem quebra de linha";
  const trimmed = value.trim();
  if (!trimmed) return "Escreva um valor";
  if (/ {5,}/.test(trimmed)) return "Não use mais de quatro espaços seguidos";
  if (trimmed.length > SHARED_VALUE_MAX_LENGTH) return `Use no máximo ${SHARED_VALUE_MAX_LENGTH} caracteres`;
  return null;
}

/** The first refused Shared Value, named by its Campo, or null when all are fine. */
export function sharedValuesProblem(values: SharedValues): string | null {
  for (const [campo, value] of Object.entries(values)) {
    const problem = sharedValueProblem(value);
    if (problem) return `Campo ${campo}: ${problem}`;
  }
  return null;
}
