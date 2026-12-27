"use client";

import { useState } from "react";

import { ChatCard, FieldError, FieldHint } from "@/components/assistente/card-parts";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { offerFields, offerHandoff, offerPreview, type AssistenteOffer } from "@/lib/assistente-view";
import { sharedValueMessage } from "@/lib/envio-wizard-view";
import { SHARED_VALUE_MAX_LENGTH } from "@/lib/shared-value";
import { templateTitle } from "@/lib/template-view";
import type { EnvioHandoff, SharedValues } from "@/types/envio";
import type { TemplateSummary } from "@/types/template";

export type OfferOutcome = "accepted" | "refused";
export type OfferDecision = OfferOutcome | null;

/**
 * The Assistente's offer: the Modelo, its message with the values in it,
 * and each value as its own field. A wrong date would go to every
 * Destinatário, so the values are never only inside the text. A Campo the
 * request did not state starts empty: it comes from the Planilha unless the
 * Operator fills it here.
 */
export function OfferCard({
  offer,
  modelo,
  decision,
  locked,
  superseded,
  onAccept,
  onRefuse,
  onValuesChange,
}: {
  offer: AssistenteOffer;
  /** The offered Modelo as Novo envio lists it. The card's fields start from it, so it is loaded first. */
  modelo: TemplateSummary;
  decision: OfferDecision;
  /** While a reply streams, or once a newer offer came: the card can't be acted on. */
  locked: boolean;
  /** A newer offer replaced this one before the Operator decided. */
  superseded: boolean;
  onAccept: (handoff: EnvioHandoff) => void;
  onRefuse: () => void;
  /** The values as the Operator edits them, so a Planilha in the chat opens with them. */
  onValuesChange?: (values: SharedValues) => void;
}): React.ReactElement {
  const fields = offerFields(offer, modelo);
  const [values, setValues] = useState<SharedValues>(() => Object.fromEntries(fields.map((f) => [f.campo, f.value])));
  const problems = fields.flatMap(({ campo }) => {
    const value = values[campo] ?? "";
    const problem = value.trim() ? sharedValueMessage(campo, value) : null;
    return problem ? [{ campo, problem }] : [];
  });
  const decided = decision !== null || superseded;

  const outcome =
    decision === "accepted"
      ? "Aberto no Novo envio. Nada foi enviado: confira tudo lá antes de enviar."
      : decision === "refused"
        ? "Modelo recusado. Diga no chat o que o aviso precisa."
        : superseded
          ? "Há uma sugestão mais nova abaixo."
          : null;

  return (
    <ChatCard
      title={templateTitle(offer.nome)}
      label={`Modelo sugerido: ${templateTitle(offer.nome)}`}
      description={<p>Modelo de mensagem sugerido</p>}
      footer={
        outcome ? (
          <p role="status" className="mr-auto text-sm text-muted-foreground">
            {outcome}
          </p>
        ) : (
          <>
            <Button variant="outline" size="sm" disabled={locked} onClick={onRefuse}>
              Não é este
            </Button>
            <Button
              size="sm"
              disabled={locked || problems.length > 0}
              onClick={() => onAccept(offerHandoff(offer, values))}
            >
              Abrir no Novo envio
            </Button>
          </>
        )
      }
    >
      <blockquote className="mb-4 bg-muted p-3 text-sm whitespace-pre-wrap">
        {offerPreview(modelo.body, values).map((segment, index) =>
          segment.type === "text" ? (
            segment.value
          ) : (
            <mark
              key={index}
              className={segment.type === "value" ? "bg-primary/15 font-semibold text-foreground" : "bg-transparent font-mono text-primary"}
            >
              {segment.value}
            </mark>
          ),
        )}
      </blockquote>

      <fieldset disabled={decided} className="grid gap-3">
        <legend className="mb-2 text-sm font-semibold">Mesmo valor para todos</legend>
        {fields.map(({ campo, stated }) => {
          const problem = problems.find((p) => p.campo === campo)?.problem;
          const id = `oferta-${offer.templateId}-${campo}`;
          return (
            <div key={campo} className="grid gap-1.5">
              <Label htmlFor={id}>
                Campo <code>{campo}</code>
              </Label>
              <Input
                id={id}
                value={values[campo] ?? ""}
                maxLength={SHARED_VALUE_MAX_LENGTH + 20}
                aria-invalid={problem !== undefined}
                aria-describedby={`${id}-ajuda`}
                placeholder={stated ? undefined : "Vem da Planilha, ou escreva aqui"}
                onChange={(event) => {
                  const next = { ...values, [campo]: event.target.value };
                  setValues(next);
                  onValuesChange?.(next);
                }}
              />
              {problem ? (
                <FieldError id={`${id}-ajuda`} messages={[`${problem}.`]} />
              ) : (
                <FieldHint id={`${id}-ajuda`}>
                  {stated
                    ? "Tirado do seu pedido. Confira antes de abrir: vai igual para todos."
                    : "O pedido não diz este valor. Deixe vazio para usar uma coluna da Planilha."}
                </FieldHint>
              )}
            </div>
          );
        })}
      </fieldset>
    </ChatCard>
  );
}
