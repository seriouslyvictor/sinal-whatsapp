/**
 * Evolution Go sets a profile picture by downloading it from a URL (http.Get),
 * so the app serves the uploaded JPEG itself for the length of that one call:
 * `offer` holds the bytes under an unguessable token, the provider fetches
 * HANDOFF_PATH?token=…, and the caller withdraws the offer when the call ends.
 *
 * The offers live in this process, kept on globalThis so the upload route and
 * the public hand-off route share them. That holds while the app runs as one
 * container (docker-compose.yaml); more replicas would need a shared store.
 */

export const HANDOFF_PATH = "/api/sender-number/profile/picture/handoff";
const TTL_MS = 60_000;

type Offer = { bytes: Uint8Array; expiresAt: number };

declare global {
  var profilePictureOffers: Map<string, Offer> | undefined;
}

function offers(): Map<string, Offer> {
  return (globalThis.profilePictureOffers ??= new Map());
}

function token(): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(32)), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** `baseUrl` is any URL on the app's origin the provider can reach, e.g. the webhook URL. */
export function offerProfilePicture(bytes: Uint8Array, baseUrl: string, now = Date.now) {
  for (const [key, offer] of offers()) if (offer.expiresAt <= now()) offers().delete(key);
  const key = token();
  offers().set(key, { bytes, expiresAt: now() + TTL_MS });
  const url = new URL(HANDOFF_PATH, baseUrl);
  url.searchParams.set("token", key);
  return { url: url.toString(), withdraw: () => { offers().delete(key); } };
}

export function takeProfilePicture(key: string | null, now = Date.now): Uint8Array | null {
  if (!key || !/^[0-9a-f]{64}$/.test(key)) return null;
  const offer = offers().get(key);
  if (!offer || offer.expiresAt <= now()) return null;
  return offer.bytes;
}

/** WhatsApp only accepts JPEG profile pictures. */
export function isJpeg(bytes: Uint8Array): boolean {
  return bytes.length > 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
}
