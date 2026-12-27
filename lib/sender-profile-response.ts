import { NextResponse } from "next/server";
import type { SenderProfileResult } from "@/types/sender-number";

export const PROFILE_HEADERS = { "Cache-Control": "no-store" };

export function profileResponse(result: SenderProfileResult) {
  const failure = result.failure;
  const status = !failure ? 200 : failure.code === "number_not_ready" ? 409 : failure.origin === "input" ? 422 : 502;
  return NextResponse.json(result, { status, headers: PROFILE_HEADERS });
}

export function profileUnavailable() {
  return NextResponse.json({ error: "Nosso sistema não conseguiu acessar o perfil do Número de envio.", reference: crypto.randomUUID() }, { status: 503, headers: PROFILE_HEADERS });
}
