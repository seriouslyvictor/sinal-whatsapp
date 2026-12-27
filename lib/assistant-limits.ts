/**
 * The Assistente's limits: code defaults, not settings, since an
 * installation has no reason to change them. Client-safe, so the chat's
 * composer enforces the same message size the route checks.
 */
export const ASSISTANT_LIMITS = {
  /** Model calls in one turn, tool round-trips included. */
  maxSteps: 5,
  /** The longest message an Operator can send, in characters. */
  maxMessageChars: 2_000,
  /** How many past messages go back to the model with each turn. */
  maxPastMessages: 12,
} as const;
