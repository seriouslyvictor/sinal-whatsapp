/**
 * GET /api/live-status - live state for the navigation prototypes (A and C):
 * Envios in flight and what is left of today's Limite de envio. Read-only and
 * throwaway, like the prototypes that poll it.
 */

import { NextResponse } from "next/server";

import { getPrisma } from "@/lib/prisma";
import { getSendingCaps, readDailyBudgetSnapshot } from "@/lib/sending-caps";
import type { LiveState } from "@/components/app-shell/live-state";

export async function GET(): Promise<NextResponse<LiveState | { error: string }>> {
  try {
    const prisma = getPrisma();
    const caps = getSendingCaps();

    const [envios, budget] = await Promise.all([
      prisma.campaign.findMany({
        where: { status: { in: ["RUNNING", "PAUSED", "PENDING"] } },
        orderBy: { updatedAt: "desc" },
        take: 3,
        select: {
          id: true,
          name: true,
          status: true,
          totalContacts: true,
          sentCount: true,
          deliveredCount: true,
          failedCount: true,
          skippedCount: true,
        },
      }),
      readDailyBudgetSnapshot(prisma, { caps }),
    ]);

    return NextResponse.json({
      envios: envios as LiveState["envios"],
      remainingToday: budget.remainingToday,
      perDay: budget.dailyLimit.limit,
      sentToday: budget.sentToday,
    });
  } catch (error) {
    console.error("[LIVE-STATUS] Error reading live state:", error);
    return NextResponse.json({ error: "Não foi possível ler o estado agora" }, { status: 500 });
  }
}
