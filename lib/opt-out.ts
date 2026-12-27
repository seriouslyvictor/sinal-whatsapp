/**
 * How a Recipient opts out, the same for every Messaging Provider. Adapters
 * that render quick-reply buttons attach OPT_OUT_BUTTON; the others append
 * OPT_OUT_LINE. Either way the reply lands on the Blocklist.
 */

/**
 * Whether a notice tells the Recipient how to opt out. Off by default: turn it
 * on unless your Recipients opted in elsewhere and already know how to leave.
 * A Recipient who replies with a stop word is opted out either way.
 */
export const NOTICES_CARRY_OPT_OUT: boolean = false;

/** The id is what the provider echoes back on a tap; the label fits Meta's 25-character limit. */
export const OPT_OUT_BUTTON = { id: "optout", label: "Não quero receber avisos" } as const;

export const OPT_OUT_LINE = "Para não receber mais avisos, responda SAIR.";

/** Small print under the body of a notice that carries the button. */
export const OPT_OUT_FOOTER = "Para não receber mais avisos, toque no botão.";

export const OPT_OUT_CONFIRMATION = "Pronto, você não vai mais receber avisos por aqui.";

export type OptOutSource = "OPT_OUT_BUTTON" | "OPT_OUT_KEYWORD";

/** The replies that opt a Recipient out; the first is the one notices mention. */
export const STOP_WORDS = ["SAIR", "PARAR", "CANCELAR", "STOP"] as const;

const FOLDED_STOP_WORDS = new Set<string>(STOP_WORDS.map((word) => word.toLowerCase()));

export function withOptOutLine(text: string): string {
  return `${text}\n\n${OPT_OUT_LINE}`;
}

/**
 * True only when the whole reply is a stop word, ignoring surrounding space,
 * case and accents. "Posso sair mais cedo?" is a normal reply, not an opt-out.
 */
export function isStopWord(text: string): boolean {
  const folded = text.normalize("NFD").replace(/\p{Diacritic}/gu, "").trim().toLowerCase();
  return FOLDED_STOP_WORDS.has(folded);
}

/** What the Confira step shows under each preview: exactly what the active provider appends. */
export type OptOutPreview =
  | { kind: "button"; label: string; footer: string }
  | { kind: "line"; text: string };

/** Null when notices carry no opt-out, so the preview shows nothing extra. */
export function optOutPreview(
  capabilities: { supportsQuickReplyButtons: boolean },
  carried: boolean = NOTICES_CARRY_OPT_OUT,
): OptOutPreview | null {
  if (!carried) return null;
  return capabilities.supportsQuickReplyButtons
    ? { kind: "button", label: OPT_OUT_BUTTON.label, footer: OPT_OUT_FOOTER }
    : { kind: "line", text: OPT_OUT_LINE };
}
