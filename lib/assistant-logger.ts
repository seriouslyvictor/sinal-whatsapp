/**
 * The Assistente's log (pino, like the campaign runner's). Lines carry counts
 * and outcomes only, never the conversation (docs/architecture.md). Server-side only.
 */
import pino from "pino";

import type { AssistantLogger } from "@/lib/assistant-turn";

let logger: AssistantLogger | null = null;

export function getAssistantLogger(): AssistantLogger {
  logger ??= pino({ level: process.env.LOG_LEVEL ?? "info" });
  return logger;
}
