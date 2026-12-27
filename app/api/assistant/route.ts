/**
 * GET  /api/assistant - { available }: whether this installation has the Assistente.
 * POST /api/assistant - one Assistente turn (docs/architecture.md), streamed.
 *
 * Body: { messages: UIMessage[], planilha? } from the chat. The conversation lives only in
 * the browser; nothing of it is stored here. `planilha` is the Planilha the
 * Operator gave: its headers and a few sample rows, masked again here,
 * sent beside the messages and never inside them. `colada` is a pasted list:
 * only the lines the existing parser could not read. Behind the login (proxy.ts).
 *   200 a UI message stream | 400 malformed | 413 message too long
 *   503 { error } when no provider key is configured
 * The provider key stays on the server.
 */
import { convertToModelMessages, createUIMessageStreamResponse, toUIMessageStream } from "ai";
import { NextRequest, NextResponse } from "next/server";

import { getAssistantLogger } from "@/lib/assistant-logger";
import { createModeloTools } from "@/lib/assistant-modelo-tools";
import { getAssistantModel } from "@/lib/assistant-provider";
import { parseAssistantRequest } from "@/lib/assistant-request";
import { runAssistantTurn } from "@/lib/assistant-turn";
import { getPrisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";

const NOT_CONFIGURED = "O Assistente não está disponível nesta instalação.";

/** Início shows the chat only when the Assistente is configured. */
export async function GET() {
  return NextResponse.json({ available: getAssistantModel() !== null });
}

export async function POST(request: NextRequest) {
  const model = getAssistantModel();
  if (!model) return NextResponse.json({ error: NOT_CONFIGURED }, { status: 503 });

  const parsed = parseAssistantRequest(await request.json().catch(() => null));
  if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: parsed.status });

  const logger = getAssistantLogger();
  const result = await runAssistantTurn({
    model,
    messages: await convertToModelMessages(parsed.messages),
    modelos: createModeloTools({ database: getPrisma() }),
    planilha: parsed.planilha,
    colada: parsed.colada,
    logger,
    now: new Date(),
  });
  return createUIMessageStreamResponse({
    stream: toUIMessageStream({
      stream: result.stream,
      // The chat tells a safety block apart from a failure by how the reply finished.
      messageMetadata: ({ part }) => (part.type === "finish" ? { finishReason: part.finishReason } : undefined),
      // The turn already logged the error's kind; its text may echo the request, so it never reaches the browser.
      onError: () => "O Assistente não conseguiu responder agora. Tente de novo.",
    }),
  });
}
