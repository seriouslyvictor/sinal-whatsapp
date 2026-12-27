/**
 * Não enviar para: remove numbers
 *
 * POST /api/blocklist/remove - ({ ids, justification? })
 *                              200 { removed, removedIds }
 *                              | 422 { code: "justification_required", optOutCount, error }
 *                              | 400 malformed body / empty ids
 * Removing an opt-out (Pediu para não receber) needs a justification. Every
 * removal is recorded durably (BlocklistRemoval).
 *
 * Contract: types/blocklist.ts. Access is gated by proxy.ts.
 */

import { NextRequest, NextResponse } from "next/server";

import { getBlocklist } from "@/lib/blocklist";
import type { RemoveNumbersRequest } from "@/types/blocklist";

const MAX_IDS = 5000;

function asRemoveRequest(value: unknown): RemoveNumbersRequest | null {
  if (typeof value !== "object" || value === null) return null;
  const { ids, justification } = value as Record<string, unknown>;
  if (!Array.isArray(ids) || ids.length === 0 || ids.length > MAX_IDS) return null;
  if (!ids.every((id) => typeof id === "string" && id !== "")) return null;
  if (justification !== undefined && justification !== null && typeof justification !== "string") return null;
  return { ids: ids as string[], justification: justification ?? undefined };
}

export async function POST(request: NextRequest) {
  let json: unknown;
  try {
    json = await request.json();
  } catch {
    return NextResponse.json({ error: "Corpo da requisição inválido." }, { status: 400 });
  }
  const body = asRemoveRequest(json);
  if (!body) {
    return NextResponse.json(
      { error: "Envie ids (lista de textos, não vazia) e, se quiser, justification (texto)." },
      { status: 400 },
    );
  }

  const result = await getBlocklist().removeEntries(body);
  if ("code" in result) return NextResponse.json(result, { status: 422 });
  return NextResponse.json(result);
}
