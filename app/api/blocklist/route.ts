/**
 * Não enviar para
 *
 * GET  /api/blocklist - The list, newest first: 200 { rows }
 * POST /api/blocklist - Include one number ({ phone, reason? }), source MANUAL
 *                       201 { status: "added", row } | 200 { status: "duplicate", row }
 *                       | 422 { status: "invalid", error } | 400 malformed body
 *
 * Contract: types/blocklist.ts. Access is gated by proxy.ts.
 */

import { NextRequest, NextResponse } from "next/server";

import { getBlocklist } from "@/lib/blocklist";
import type { BlocklistListResponse, IncludeNumberRequest } from "@/types/blocklist";

export async function GET() {
  const rows = await getBlocklist().listRows();
  return NextResponse.json<BlocklistListResponse>({ rows });
}

function asIncludeRequest(value: unknown): IncludeNumberRequest | null {
  if (typeof value !== "object" || value === null) return null;
  const { phone, reason } = value as Record<string, unknown>;
  if (typeof phone !== "string") return null;
  if (reason !== undefined && reason !== null && typeof reason !== "string") return null;
  return { phone, reason: reason ?? undefined };
}

export async function POST(request: NextRequest) {
  let json: unknown;
  try {
    json = await request.json();
  } catch {
    return NextResponse.json({ error: "Corpo da requisição inválido." }, { status: 400 });
  }
  const body = asIncludeRequest(json);
  if (!body) {
    return NextResponse.json({ error: "Envie phone (texto) e, se quiser, reason (texto)." }, { status: 400 });
  }

  const result = await getBlocklist().includeNumber(body);
  if (result.status === "invalid") return NextResponse.json(result, { status: 422 });
  return NextResponse.json(result, { status: result.status === "added" ? 201 : 200 });
}
