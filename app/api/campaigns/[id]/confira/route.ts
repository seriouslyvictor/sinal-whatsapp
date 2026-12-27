/**
 * GET /api/campaigns/[id]/confira - What Novo envio needs to reopen a Rascunho at Confira
 */

import { NextRequest, NextResponse } from "next/server";

import { readDraftHandoff } from "@/lib/envio-draft";
import { getPrisma } from "@/lib/prisma";

export async function GET(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const result = await readDraftHandoff(getPrisma(), id);
    if (!result.found) return NextResponse.json({ success: false, error: "Campaign not found" }, { status: 404 });
    if (!result.handoff) {
      return NextResponse.json({ success: false, error: "Only a Rascunho can go back to Confira" }, { status: 409 });
    }
    return NextResponse.json({ success: true, data: { name: result.name, handoff: result.handoff } });
  } catch (error) {
    console.error("[CAMPAIGN] Error reading Rascunho for Confira:", error);
    return NextResponse.json({ success: false, error: "Failed to read the Rascunho" }, { status: 500 });
  }
}
