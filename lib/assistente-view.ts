/**
 * Pure view logic for the Assistente chat on Início: reading the offer
 * out of a reply, the offer card's fields and preview, the handoff to Novo
 * envio, and what to tell the Operator when a reply fails. Client-safe.
 */
import type { ModeloProposal } from "@/lib/assistant-modelo-tools";
import { splitBodySegments } from "@/lib/template-view";
import type { EnvioHandoff, SharedValues } from "@/types/envio";

/** An accepted offer_template result. */
export type AssistenteOffer = { templateId: string; nome: string; sharedValues: SharedValues };

type PartLike = { type: string; state?: string; output?: unknown; text?: string };

function acceptedOffer(part: PartLike): AssistenteOffer | null {
  if (part.type !== "tool-offer_template" || part.state !== "output-available") return null;
  const output = part.output as { ok?: unknown; oferta?: AssistenteOffer } | undefined;
  return output?.ok === true && output.oferta ? output.oferta : null;
}

/** The reply's last accepted offer: the model may have corrected itself before it. */
export function latestOffer(message: { parts: readonly PartLike[] }): AssistenteOffer | null {
  return message.parts.reduce<AssistenteOffer | null>((found, part) => acceptedOffer(part) ?? found, null);
}

function acceptedProposal(part: PartLike): ModeloProposal | null {
  if (part.type !== "tool-propose_template" || part.state !== "output-available") return null;
  const output = part.output as { ok?: unknown; proposta?: ModeloProposal } | undefined;
  return output?.ok === true && output.proposta ? output.proposta : null;
}

/** The reply's last accepted proposal of a new Modelo; a refused one never reaches the card. */
export function latestProposal(message: { parts: readonly PartLike[] }): ModeloProposal | null {
  return message.parts.reduce<ModeloProposal | null>((found, part) => acceptedProposal(part) ?? found, null);
}

function isToolInFlight(part: PartLike, type: string): boolean {
  return part.type === type && part.state !== "output-available" && part.state !== "output-error";
}

/**
 * Label for an in-flight Assistente tool call while a turn is active.
 * Always null once the turn ends (stopped or errored) so the orb returns to idle.
 */
export function activeToolAction(
  message: { parts: readonly PartLike[] } | undefined,
  busy: boolean,
): string | null {
  if (!busy || !message) return null;
  if (message.parts.some((p) => isToolInFlight(p, "tool-read_recipients"))) {
    return "Lendo a lista colada…";
  }
  if (message.parts.some((p) => isToolInFlight(p, "tool-set_column_matching"))) {
    return "Combinando as colunas da Planilha…";
  }
  if (
    !latestOffer(message) &&
    !latestProposal(message) &&
    message.parts.some((p) => isToolInFlight(p, "tool-get_template"))
  ) {
    return "Lendo o Modelo de mensagem…";
  }
  return null;
}

/** One editable field on the card. A Campo the request did not state starts empty, never guessed. */
export type OfferField = { campo: string; value: string; stated: boolean };

export function offerFields(offer: AssistenteOffer, modelo: { variables: { name: string }[] }): OfferField[] {
  return modelo.variables.map(({ name }) => {
    const value = offer.sharedValues[name];
    return value === undefined ? { campo: name, value: "", stated: false } : { campo: name, value, stated: true };
  });
}

export type PreviewSegment = { type: "text" | "campo" | "value"; value: string };

/** The message with the card's values in it; a Campo still empty stays a blank, to come from the Planilha. */
export function offerPreview(body: string, values: SharedValues): PreviewSegment[] {
  return splitBodySegments(body).map((segment) => {
    if (segment.type === "text") return segment;
    const value = values[segment.value]?.trim();
    return value ? { type: "value", value } : segment;
  });
}

/** What Novo envio opens with: the values as the Operator left them on the card. */
export function offerHandoff(offer: AssistenteOffer, values: SharedValues): EnvioHandoff {
  const sharedValues = Object.fromEntries(
    Object.entries(values)
      .map(([campo, value]) => [campo, value.trim()] as const)
      .filter(([, value]) => value !== ""),
  );
  return { templateId: offer.templateId, sharedValues };
}

export type AssistenteProblem = { kind: "blocked" | "failed"; message: string };

const FAILED = "O Assistente não conseguiu responder agora. Tente de novo.";

/** The route answers its own refusals as { error } in pt-BR; anything else is technical. */
function routeError(error: Error): string | null {
  try {
    const parsed = JSON.parse(error.message) as { error?: unknown };
    return typeof parsed.error === "string" ? parsed.error : null;
  } catch {
    return null;
  }
}

/**
 * What to tell the Operator about the last reply, or null when it went
 * through: a plain answer, or an accepted offer (which ends on its tool call).
 * A safety block gets its own message, since trying again won't help; a reply
 * that stopped short (the step limit, cut off) offers a retry like a failure.
 */
export function assistenteProblem(reply: {
  error: Error | undefined;
  finishReason: string | undefined;
  /** Whether the reply holds an accepted offer. */
  offered: boolean;
}): AssistenteProblem | null {
  if (reply.finishReason === "content-filter") {
    return {
      kind: "blocked",
      message:
        "O serviço de IA não respondeu a este pedido por causa do filtro de segurança dele. Tentar de novo não muda a resposta: comece pelo Novo envio e escolha o Modelo de mensagem.",
    };
  }
  if (reply.error) return { kind: "failed", message: routeError(reply.error) ?? FAILED };
  const finished =
    reply.finishReason === undefined || reply.finishReason === "stop" || (reply.finishReason === "tool-calls" && reply.offered);
  return finished ? null : { kind: "failed", message: FAILED };
}
