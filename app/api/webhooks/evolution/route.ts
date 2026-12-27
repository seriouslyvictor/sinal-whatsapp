import { NextResponse } from "next/server";

import { handleEvolutionWebhook } from "@/lib/evolution-webhook-request";
import { getMessageSender } from "@/lib/messaging-provider";
import { getPrisma } from "@/lib/prisma";

export async function POST(request: Request) {
  return handleEvolutionWebhook(request, {
    database: getPrisma(),
    sender: getMessageSender(),
    secret: process.env.EVOLUTION_WEBHOOK_SECRET,
  });
}

export async function GET() {
  return NextResponse.json({
    success: true,
    message: "Evolution webhook endpoint is active",
    timestamp: new Date().toISOString(),
  });
}
