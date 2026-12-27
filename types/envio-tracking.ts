import type { OptOutPreview } from "@/lib/opt-out";
import type { FailureBreakdown } from "@/lib/envio-tracking-view";
import type { Campaign } from "@/types/campaign";

export type RecipientStatus = "PENDING" | "QUEUED" | "SENT" | "DELIVERED" | "READ" | "FAILED" | "SKIPPED";

export interface TrackedRecipient {
  id: string;
  phone: string;
  name: string | null;
  status: RecipientStatus;
  errorMessage: string | null;
  skipReason: string | null;
}

/** The Modelo as the tracking page shows it; the image bytes stay behind /api/templates/[id]/image. */
export interface TrackedTemplate {
  id: string;
  name: string;
  body: string;
  hasImage: boolean;
  /** The Modelo's last edit; versions the image URL. */
  updatedAt: string;
}

/** One Recipient's message as it goes out, for the preview pager. */
export interface RecipientPreview {
  id: string;
  phone: string;
  name: string | null;
  text: string;
}

export interface TrackedEnvio extends Omit<Campaign, "template"> {
  template: TrackedTemplate | null;
  /** Campo → the value every Recipient got (Mesmo valor para todos); null when none, as on older Envios. */
  sharedValues: Record<string, string> | null;
  /** Opened from an Assistente handoff. */
  preparedByAssistant: boolean;
  messages: TrackedRecipient[];
  messageStats: Partial<Record<RecipientStatus, number>>;
  /** The first Recipients' messages, skipped ones left out (at most ENVIO_PREVIEW_COUNT). */
  previews: RecipientPreview[];
  /** What the active provider adds under each message, as on the Confira step. */
  optOut: OptOutPreview | null;
  /** For a Falhou Envio: its failed Mensagens by whether a retry can work; null otherwise. */
  failures: FailureBreakdown | null;
  /** What is left of today's Limite de envio, for a DRAFT or FAILED Envio that can still be sent; null otherwise. */
  remainingToday: number | null;
}

export interface TrackingResponse {
  success: boolean;
  data: TrackedEnvio;
  pagination: { page: number; limit: number; total: number; totalPages: number };
}
