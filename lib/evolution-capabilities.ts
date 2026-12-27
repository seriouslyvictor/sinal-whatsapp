import type { MessageSenderCapabilities } from "@/lib/message-sender";

/**
 * Evolution Go is an unofficial WhatsApp Web connection (`whatsapp_web`), so it is paced slowly:
 * a random 20-40s gap per number. It sends at most 100 messages a day, counting
 * every send, and a new number warms up to that (docs/architecture.md). Templates are
 * approved by the app itself.
 * Quick-reply buttons are off: on 2026-10-02 the test number's /send/button
 * was refused by WhatsApp ("server returned error 405", Evolution Go
 * 0.7.2-pr117), so notices carry the stop-word line instead. The button path
 * stays built and tested for a deployment where buttons work.
 */
export const EVOLUTION_CAPABILITIES: MessageSenderCapabilities = {
  connectionType: "whatsapp_web",
  pacing: { minGapSeconds: 20, maxGapSeconds: 40 },
  typingIndicator: true,
  dailyMaximum: 100,
  warmUp: [
    { throughDay: 3, perDay: 32 },
    { throughDay: 7, perDay: 50 },
    { throughDay: 14, perDay: 75 },
  ],
  supportsQuickReplyButtons: false,
  approvalMode: "simulated",
};
