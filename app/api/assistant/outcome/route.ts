/**
 * POST /api/assistant/outcome - what the Operator did with an Assistente offer.
 *
 * Body: { outcome: "accepted" | "refused" }. Only the outcome is logged, never
 * the offer, the request text or a Shared Value: with nothing stored, this is
 * how use of the Assistente is counted. Behind the login (proxy.ts).
 *   204 logged | 400 malformed
 */
import { NextRequest, NextResponse } from "next/server";

import { getAssistantLogger } from "@/lib/assistant-logger";
import { INVALID_REQUEST, parseAssistantOutcome } from "@/lib/assistant-request";

export async function POST(request: NextRequest) {
  const outcome = parseAssistantOutcome(await request.json().catch(() => null));
  if (!outcome) return NextResponse.json({ error: INVALID_REQUEST }, { status: 400 });
  getAssistantLogger().info({ event: "assistant.outcome", outcome });
  return new NextResponse(null, { status: 204 });
}
