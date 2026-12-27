/**
 * Não enviar para: include a spreadsheet's phones
 *
 * POST /api/blocklist/import - ({ phones: [{ rowNumber, value }], dryRun })
 *                              200 { newCount, duplicateCount, invalid, added }
 *                              | 400 malformed body
 * dryRun: true previews and writes nothing.
 *
 * Contract: types/blocklist.ts. Access is gated by proxy.ts.
 */

import { NextRequest, NextResponse } from "next/server";

import { getBlocklist } from "@/lib/blocklist";
import type { ImportNumbersRequest } from "@/types/blocklist";

const MAX_ROWS = 20000;

function asImportRequest(value: unknown): ImportNumbersRequest | null {
  if (typeof value !== "object" || value === null) return null;
  const { phones, dryRun } = value as Record<string, unknown>;
  if (!Array.isArray(phones) || phones.length > MAX_ROWS || typeof dryRun !== "boolean") return null;
  const parsed: ImportNumbersRequest["phones"] = [];
  for (const entry of phones) {
    const item = entry as Record<string, unknown> | null;
    if (typeof item?.rowNumber !== "number" || typeof item?.value !== "string") return null;
    parsed.push({ rowNumber: item.rowNumber, value: item.value });
  }
  return { phones: parsed, dryRun };
}

export async function POST(request: NextRequest) {
  let json: unknown;
  try {
    json = await request.json();
  } catch {
    return NextResponse.json({ error: "Corpo da requisição inválido." }, { status: 400 });
  }
  const body = asImportRequest(json);
  if (!body) {
    return NextResponse.json(
      { error: "Envie phones (lista de { rowNumber, value }) e dryRun (verdadeiro ou falso)." },
      { status: 400 },
    );
  }
  return NextResponse.json(await getBlocklist().importNumbers(body));
}
