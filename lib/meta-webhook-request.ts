import { createHmac, timingSafeEqual } from "node:crypto";

import { NextResponse } from "next/server";

import { createIncomingEventHandler, type IncomingEventDependencies } from "@/lib/incoming-events";
import { normalizeMetaWebhook } from "@/lib/meta-webhook";

export type MetaWebhookDependencies = IncomingEventDependencies & {
  /** META_APP_SECRET; signs every POST. Requests are refused without it. */
  readonly appSecret: string | undefined;
  /** META_PHONE_NUMBER_ID; events from any other number are ignored when set. */
  readonly phoneNumberId?: string | undefined;
};

export type MetaHandshakeConfig = {
  /** META_WEBHOOK_VERIFY_TOKEN */
  readonly verifyToken: string | undefined;
};

function equalSecrets(supplied: string, expected: string): boolean {
  const suppliedBytes = Buffer.from(supplied);
  const expectedBytes = Buffer.from(expected);
  return suppliedBytes.length === expectedBytes.length && timingSafeEqual(suppliedBytes, expectedBytes);
}

/** Meta's subscription handshake: echo hub.challenge as plain text for the right token. */
export function handleMetaHandshake(request: Request, { verifyToken }: MetaHandshakeConfig): Response {
  const params = new URL(request.url).searchParams;
  const token = params.get("hub.verify_token");
  const challenge = params.get("hub.challenge");
  if (
    !verifyToken ||
    params.get("hub.mode") !== "subscribe" ||
    token === null ||
    challenge === null ||
    !equalSecrets(token, verifyToken)
  ) {
    return new Response("Forbidden", { status: 403 });
  }
  return new Response(challenge, { status: 200, headers: { "Content-Type": "text/plain" } });
}

/** `sha256=` + HMAC-SHA256 hex of the raw body, compared in constant time. */
function signatureMatches(rawBody: string, header: string | null, appSecret: string): boolean {
  if (!header) return false;
  const expected = `sha256=${createHmac("sha256", appSecret).update(rawBody).digest("hex")}`;
  return equalSecrets(header, expected);
}

/** Meta's webhook: verify the signature on the raw body, then normalize and apply through the provider-neutral handler. */
export async function handleMetaWebhook(
  request: Request,
  dependencies: MetaWebhookDependencies,
): Promise<Response> {
  if (!dependencies.appSecret) {
    console.error("[META_WEBHOOK] META_APP_SECRET is not configured");
    return NextResponse.json(
      { success: false, error: "Webhook authentication is not configured" },
      { status: 503 },
    );
  }

  const rawBody = await request.text();
  if (!signatureMatches(rawBody, request.headers.get("x-hub-signature-256"), dependencies.appSecret)) {
    return NextResponse.json({ success: false, error: "Unauthorized webhook" }, { status: 401 });
  }

  let payload: unknown;
  try {
    payload = JSON.parse(rawBody);
  } catch {
    return NextResponse.json({ success: false, error: "Invalid JSON payload" }, { status: 400 });
  }

  const events = normalizeMetaWebhook(payload).filter(
    (event) => !dependencies.phoneNumberId || event.providerAccountId === dependencies.phoneNumberId,
  );
  if (events.length === 0) return NextResponse.json({ success: true, message: "Event ignored" });

  try {
    const handler = createIncomingEventHandler(dependencies);
    const data = [];
    for (const event of events) data.push(await handler.handle(event));
    return NextResponse.json({ success: true, data });
  } catch (error) {
    console.error("[META_WEBHOOK] Incoming event failed:", error);
    return NextResponse.json(
      { success: false, error: "Failed to apply incoming event" },
      { status: 500 },
    );
  }
}
