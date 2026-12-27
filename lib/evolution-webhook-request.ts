import { timingSafeEqual } from "node:crypto";

import { NextResponse } from "next/server";

import { normalizeEvolutionWebhook } from "@/lib/evolution-webhook";
import { createIncomingEventHandler, type IncomingEventDependencies } from "@/lib/incoming-events";

export type EvolutionWebhookDependencies = IncomingEventDependencies & {
  /** EVOLUTION_WEBHOOK_SECRET; requests without it are refused. */
  readonly secret: string | undefined;
};

function suppliedWebhookSecret(request: Request): string | null {
  return (
    request.headers.get("x-evolution-webhook-secret") ??
    new URL(request.url).searchParams.get("secret")
  );
}

function webhookSecretMatches(request: Request, expected: string): boolean {
  const supplied = suppliedWebhookSecret(request);
  if (!supplied) return false;

  const expectedBytes = Buffer.from(expected);
  const suppliedBytes = Buffer.from(supplied);
  return (
    expectedBytes.length === suppliedBytes.length &&
    timingSafeEqual(expectedBytes, suppliedBytes)
  );
}

/** Evolution Go's webhook: authenticate, normalize, and apply through the provider-neutral handler. */
export async function handleEvolutionWebhook(
  request: Request,
  dependencies: EvolutionWebhookDependencies,
): Promise<Response> {
  if (!dependencies.secret) {
    console.error("[EVOLUTION_WEBHOOK] EVOLUTION_WEBHOOK_SECRET is not configured");
    return NextResponse.json(
      { success: false, error: "Webhook authentication is not configured" },
      { status: 503 },
    );
  }
  if (!webhookSecretMatches(request, dependencies.secret)) {
    return NextResponse.json(
      { success: false, error: "Unauthorized webhook" },
      { status: 401 },
    );
  }

  let payload: unknown;
  try {
    payload = await request.json();
  } catch {
    return NextResponse.json(
      { success: false, error: "Invalid JSON payload" },
      { status: 400 },
    );
  }

  const event = normalizeEvolutionWebhook(payload);
  if (!event) {
    return NextResponse.json({ success: true, message: "Event ignored" });
  }

  const connection = await dependencies.database.senderNumber.findFirst({
    where: { provider: "evolution", providerAccountId: event.providerAccountId },
    select: { id: true },
  });
  if (!connection) {
    return NextResponse.json({
      success: true,
      message: "Foreign Evolution instance ignored",
    });
  }

  try {
    const data = await createIncomingEventHandler(dependencies).handle(event);
    return NextResponse.json({ success: true, data });
  } catch (error) {
    console.error("[EVOLUTION_WEBHOOK] Incoming event failed:", error);
    return NextResponse.json(
      { success: false, error: "Failed to apply incoming event" },
      { status: 500 },
    );
  }
}
