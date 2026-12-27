import type { Prisma, SenderNumber } from "@prisma/client";
import type { ConnectionChallenge, PairingMethod, SenderProfileChange } from "@/types/sender-number";

export type ProfileChange = SenderProfileChange | { field: "picture"; image: Uint8Array };
export type ProviderProfile = { name: string | null; about: string | null; picture: { id: string; url: string } | null };

export interface SenderConnectionAdapter {
  readonly provider: string;
  readonly methods: readonly PairingMethod[];
  setup(): Promise<{ providerAccountId: string; credentials: Prisma.InputJsonObject }>;
  inspect(number: SenderNumber): Promise<{ connected: boolean; phone: string | null }>;
  exists(number: SenderNumber): Promise<boolean>;
  begin(number: SenderNumber, method: PairingMethod, phone?: string): Promise<ConnectionChallenge | null>;
  readChallenge(number: SenderNumber): Promise<ConnectionChallenge | null>;
  /**
   * Ends the provider-side session so another number can be paired, and
   * retires the provider account. Idempotent: an account already gone is not
   * an error. `unlinked` is true only when the provider confirmed it removed
   * the session; false means none was active, or it could not be confirmed.
   *
   * Evolution: DELETE /instance/logout, then delete the instance.
   * Meta Cloud API: POST /{phone-number-id}/deregister. It keeps the number
   * and history in the WABA, is limited to 10 calls per number per 72 hours,
   * and does not renew messaging limits, which are shared by the whole
   * business portfolio..
   */
  release(number: SenderNumber): Promise<{ unlinked: boolean }>;
  /** Reads the connected number's profile. `number.phone` is the confirmed phone. */
  readProfile(number: SenderNumber): Promise<ProviderProfile>;
  /** `picture` is a JPEG; the caller reads the profile back to confirm the change. */
  updateProfile(number: SenderNumber, change: ProfileChange): Promise<void>;
  classifyFailure(error: unknown): SenderConnectionError;
}

export class SenderConnectionError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly origin: "application" | "adapter" | "whatsapp" | "input" | "unknown" = "unknown",
    readonly retryable = false,
  ) { super(message); this.name = "SenderConnectionError"; }
}
