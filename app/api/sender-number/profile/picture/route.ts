import { NextResponse } from "next/server";
import { isJpeg } from "@/lib/profile-picture-handoff";
import { getSenderNumbers } from "@/lib/sender-number-runtime";
import { PROFILE_PICTURE_MAX_BYTES } from "@/lib/sender-numbers";
import { PROFILE_HEADERS, profileResponse, profileUnavailable } from "@/lib/sender-profile-response";

/** Body: the JPEG itself. The browser crops and converts the chosen photo first. */
export async function POST(request: Request) {
  const invalid = () => NextResponse.json({ error: "Escolha uma foto de até 2 MB." }, { status: 400, headers: PROFILE_HEADERS });
  if (request.headers.get("content-type") !== "image/jpeg" || Number(request.headers.get("content-length") ?? 0) > PROFILE_PICTURE_MAX_BYTES) return invalid();
  const image = new Uint8Array(await request.arrayBuffer().catch(() => new ArrayBuffer(0)));
  if (!isJpeg(image) || image.length > PROFILE_PICTURE_MAX_BYTES) return invalid();
  try { return profileResponse(await getSenderNumbers().updateProfile({ field: "picture", image })); }
  catch { return profileUnavailable(); }
}
