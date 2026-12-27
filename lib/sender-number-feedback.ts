/**
 * Pure feedback logic for the Número de envio screen.
 * `becameReady(false, true)` -> true; `becameReady(null, true)` -> false (already connected on first load).
 */

import { numberStateDisplay, type NumberState, type StatusDisplay } from "@/lib/status-display";

/** True only when an already-observed, not-ready number becomes ready. */
export function becameReady(previousReady: boolean | null, ready: boolean): boolean {
  return previousReady === false && ready;
}

export interface ConnectionMarkInput {
  loaded: boolean;
  requestError: boolean;
  state?: NumberState | "awaiting";
  ready: boolean;
  pairing: boolean;
}

/** StatusMark status and pt-BR label for the connection badge; pairing reads as running. */
export function connectionMark(input: ConnectionMarkInput): StatusDisplay {
  if (input.requestError || input.state === "unknown") return { ...numberStateDisplay("unknown"), label: "Não foi possível verificar" };
  if (!input.loaded) return numberStateDisplay("checking");
  if (input.ready) return numberStateDisplay("connected");
  if (input.pairing) return { status: "running", label: "Aguardando conexão" };
  return numberStateDisplay("disconnected");
}

/** The last four digits the Operator types to unlock Desconectar: `confirmsPhone("43-00", "5511987654300")` -> true. */
export function confirmsPhone(typed: string, phone: string | null): boolean {
  const digits = typed.replace(/\D/g, "");
  return !!phone && phone.length >= 4 && digits.length === 4 && phone.endsWith(digits);
}
