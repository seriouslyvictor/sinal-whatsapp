import { NextResponse } from "next/server";
import { describeConnectionType } from "@/lib/connection-type";
import { getMessageSender } from "@/lib/messaging-provider";
import { getPrisma } from "@/lib/prisma";
import { readDailyLimit } from "@/lib/sending-caps";

const headers = { "Cache-Control": "no-store" };

export async function GET() {
  try {
    const { capabilities } = getMessageSender();
    const dailyLimit = await readDailyLimit(getPrisma(), { capabilities });
    return NextResponse.json(describeConnectionType(capabilities, dailyLimit), { headers });
  } catch {
    return NextResponse.json({ error: "Nosso sistema não conseguiu ler o tipo de conexão." }, { status: 503, headers });
  }
}
