/**
 * The send moment at Confira: save the Envio (POST /api/campaigns), then start
 * it (POST /api/campaigns/[id]/start). Client-safe; `fetch` is injected so the
 * two-call contract can be tested.
 *
 * A start the server refuses leaves the Envio as a Rascunho. The Operator still
 * lands on its page, which explains the refusal (from `motivo`) and offers
 * Enviar again.
 */
import type { CreateEnvioRequest, CreateEnvioResponse, SendPreparation } from "@/types/envio";

export type SendOutcome =
  /** Nothing was saved, so nothing was sent; the Operator stays on Confira. */
  | { saved: false; error: string; preparation?: SendPreparation }
  /** Saved. `refusal` is the start refusal code, or null when it started (or the answer was lost). */
  | { saved: true; id: string; refusal: string | null };

type Fetch = (input: string, init?: RequestInit) => Promise<Response>;

export async function sendEnvio(body: CreateEnvioRequest, fetchFn: Fetch): Promise<SendOutcome> {
  let id: string;
  try {
    const response = await fetchFn("/api/campaigns", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const data = (await response.json()) as CreateEnvioResponse;
    if (!data.success) {
      return { saved: false, error: `${data.error.replace(/\.$/, "")}. Nenhuma mensagem foi enviada.`, preparation: data.preparation };
    }
    id = data.data.id;
  } catch {
    return { saved: false, error: "Não foi possível salvar o envio. Nenhuma mensagem foi enviada. Tente de novo." };
  }

  try {
    const response = await fetchFn(`/api/campaigns/${id}/start`, { method: "POST" });
    const data = (await response.json()) as { success: boolean; code?: string };
    if (!response.ok || !data.success) return { saved: true, id, refusal: data.code ?? "unknown" };
  } catch {
    // Unknown whether it started: the Envio's page polls and shows its real state.
  }
  return { saved: true, id, refusal: null };
}

/** Where the Operator lands after Enviar: the Envio's page, with the refusal when the start was refused. */
export function envioPagePath(id: string, refusal: string | null): string {
  return refusal ? `/campaigns/${id}?motivo=${encodeURIComponent(refusal)}` : `/campaigns/${id}`;
}
