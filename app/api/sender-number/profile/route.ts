import { NextResponse } from "next/server";
import { getSenderNumbers } from "@/lib/sender-number-runtime";
import { PROFILE_HEADERS, profileResponse, profileUnavailable } from "@/lib/sender-profile-response";

export async function GET() {
  try { return profileResponse(await getSenderNumbers().readProfile()); }
  catch { return profileUnavailable(); }
}

export async function PATCH(request: Request) {
  const body: unknown = await request.json().catch(() => null);
  if (!body || typeof body !== "object" || !("field" in body) || !("value" in body) || body.field !== "about" || typeof body.value !== "string") return NextResponse.json({ error: "Solicitação inválida." }, { status: 400, headers: PROFILE_HEADERS });
  try { return profileResponse(await getSenderNumbers().updateProfile({ field: "about", value: body.value })); }
  catch { return profileUnavailable(); }
}
