/**
 * Auto-matches Planilha columns to a Modelo's Campos by name. Pure and
 * client-safe: the wizard uses it to pre-fill the mapping the Operator can then
 * correct.
 */

import type { ColumnMapping } from "@/types/envio";

/** Lowercase words with accents stripped; `_`, `-` and spaces all separate words. */
function words(name: string): string[] {
  return name
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .split(/[\s_-]+/)
    .filter(Boolean);
}

/**
 * Exact name first (ignoring case, accents and separators), then the header
 * that contains all of the Campo's words ("Data da aula" for `data_aula`),
 * the shortest such header winning. A header serves one Campo only; Campos
 * with no match are left out.
 */
export function matchColumnsToCampos(campos: string[], headers: string[]): ColumnMapping {
  const headerWords = headers.map(words);
  const taken = new Set<number>();
  const mapping: ColumnMapping = {};
  const remaining: string[] = [];

  for (const campo of campos) {
    const wanted = words(campo).join(" ");
    const index = headerWords.findIndex(
      (candidate, i) => !taken.has(i) && candidate.join(" ") === wanted,
    );
    if (index === -1) {
      remaining.push(campo);
    } else {
      taken.add(index);
      mapping[campo] = headers[index];
    }
  }

  // The most specific Campos claim first, so `aula` cannot take the header `data_aula` needs.
  remaining.sort((a, b) => words(b).length - words(a).length);
  for (const campo of remaining) {
    const wanted = words(campo);
    if (wanted.length === 0) continue;
    let best = -1;
    headerWords.forEach((candidate, i) => {
      if (taken.has(i) || !wanted.every((word) => candidate.includes(word))) return;
      if (best === -1 || candidate.length < headerWords[best].length) best = i;
    });
    if (best !== -1) {
      taken.add(best);
      mapping[campo] = headers[best];
    }
  }

  return mapping;
}
