/** Browser-safe connection views. Never add credentials or raw provider errors. */
export type PairingMethod = "qr" | "phone_code";
export type ConnectionChallenge =
  | { kind: "qr"; image: string; expiresAt: string | null }
  | { kind: "phone_code"; code: string; expiresAt: string | null };
export type ConnectionFailure = {
  code: string;
  origin: "application" | "adapter" | "whatsapp" | "input" | "unknown";
  message: string;
  retryable: boolean;
  retryAt: string | null;
  reference: string;
};
export type SenderNumberView = {
  id: string | null;
  state: "connected" | "disconnected" | "awaiting" | "unknown";
  ready: boolean;
  phone: string | null;
  checkedAt: string | null;
  methods: readonly PairingMethod[];
  generation: number;
  challenge: ConnectionChallenge | null;
  retryAt: string | null;
  failure: ConnectionFailure | null;
};
/** `warmUp`: the answer to "Este número é novo ou foi pouco usado em conversas reais?" (default true). */
export type BeginPairing = { method: PairingMethod; phone?: string; requestId: string; warmUp?: boolean };
/** `phone` is the number the Operator saw, so a stale screen cannot release another one. */
export type ReleaseNumber = { phone: string };
/** `unlinked`: the provider confirmed the session ended. When false, the old phone may still list the device. */
export type ReleaseResult = { view: SenderNumberView; unlinked: boolean };
/** The Sender Number's WhatsApp profile as Recipients see it. `picture` is a short-lived image URL. */
export type SenderProfile = { name: string | null; about: string | null; picture: string | null };
/** Only the recado: Evolution Go cannot change the profile name (see lib/evolution-api.ts). */
export type SenderProfileChange = { field: "about"; value: string };
/** `confirmed`: reading the profile back showed the change. False means WhatsApp accepted it without showing it yet. */
export type SenderProfileResult = { profile: SenderProfile | null; confirmed: boolean; failure: ConnectionFailure | null };
