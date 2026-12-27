/**
 * POST /api/campaigns/prepare - the Confira step: previews, ready Recipients and problem rows.
 */

import { NextRequest, NextResponse } from "next/server";

import { parsePrepareBody } from "@/lib/envio-request";
import { getMessageSender } from "@/lib/messaging-provider";
import { optOutPreview } from "@/lib/opt-out";
import { getPrisma } from "@/lib/prisma";
import { createSendPreparation, SendPreparationError } from "@/lib/send-preparation";
import type { PrepareResponse } from "@/types/envio";

export async function POST(request: NextRequest): Promise<NextResponse<PrepareResponse>> {
  const body: unknown = await request.json().catch(() => null);
  const parsed = parsePrepareBody(body);
  if (!parsed.ok) {
    return NextResponse.json({ success: false, error: parsed.error }, { status: 400 });
  }

  try {
    const sender = getMessageSender();
    const preparation = await createSendPreparation({ database: getPrisma(), findWithoutWhatsApp: sender.findWithoutWhatsApp?.bind(sender) }).prepare(parsed.input);
    const { capabilities } = sender;
    const optOut = optOutPreview(capabilities);
    return NextResponse.json({ success: true, data: { ...preparation, optOut, pacing: capabilities.pacing } });
  } catch (error) {
    if (error instanceof SendPreparationError) {
      const status = error.code === "template_not_found" ? 404 : error.code === "invalid_shared_value" ? 422 : 409;
      return NextResponse.json({ success: false, error: error.message }, { status });
    }
    console.error("[CAMPAIGNS] Error preparing send:", error);
    return NextResponse.json(
      { success: false, error: "Não foi possível conferir a planilha" },
      { status: 500 },
    );
  }
}
