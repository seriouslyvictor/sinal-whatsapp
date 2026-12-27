import { NextResponse } from "next/server";
import { getSenderNumbers } from "@/lib/sender-number-runtime";
import type { BeginPairing } from "@/types/sender-number";

const headers = { "Cache-Control": "no-store" };
function unavailable() {
  return NextResponse.json({ error: "Nosso sistema não conseguiu acessar o Número de envio.", reference: crypto.randomUUID() }, { status: 503, headers });
}

export async function GET(request: Request) {
  try {
    const generation = new URL(request.url).searchParams.get("generation");
    if (generation !== null && !/^\d{1,9}$/.test(generation)) return NextResponse.json({ error: "Solicitação inválida." }, { status: 400, headers });
    const numbers = getSenderNumbers();
    const view = generation === null ? await numbers.inspect() : await numbers.readChallenge(Number(generation));
    return NextResponse.json(view, { headers });
  } catch { return unavailable(); }
}

export async function POST(request: Request) {
  const body: unknown = await request.json().catch(() => null);
  if (!body || typeof body !== "object" || !("method" in body) || !("requestId" in body) || typeof body.requestId !== "string" || !["qr", "phone_code"].includes(String(body.method)) || ("phone" in body && typeof body.phone !== "string") || ("warmUp" in body && typeof body.warmUp !== "boolean")) return NextResponse.json({ error: "Solicitação inválida." }, { status: 400, headers });
  try {
    const view = await getSenderNumbers().begin(body as BeginPairing);
    return NextResponse.json(view, { status: view.failure ? (view.failure.origin === "input" ? 422 : 409) : 200, headers });
  } catch { return unavailable(); }
}

export async function DELETE(request: Request) {
  const body: unknown = await request.json().catch(() => null);
  if (!body || typeof body !== "object" || !("phone" in body) || typeof body.phone !== "string" || !/^\d{8,15}$/.test(body.phone)) return NextResponse.json({ error: "Solicitação inválida." }, { status: 400, headers });
  try {
    const result = await getSenderNumbers().release({ phone: body.phone });
    const failure = result.view.failure;
    return NextResponse.json(result, { status: failure ? (failure.origin === "input" ? 409 : 502) : 200, headers });
  } catch { return unavailable(); }
}
