"use client";

// The one way an Envio starts, on Confira and on a Rascunho's tracking page:
// the button names who receives it, and the hold restates what goes out.

import { Loader2 } from "lucide-react";

import { ExpandableText } from "@/components/expandable-text";
import { HoldToConfirm } from "@/components/envio/hold-to-confirm";
import { MessageBubble } from "@/components/envio/message-bubble";
import { remainingAfterSend, sendLabel } from "@/lib/envio-wizard-view";
import type { RecipientPreview } from "@/types/envio-tracking";

interface SendConfirmProps {
  /** The Modelo's display title (templateTitle). */
  templateTitle: string;
  count: number;
  /** One Destinatário's message as it goes out; null when none is available. */
  sample: RecipientPreview | null;
  /** What is left of today's Limite de envio; null when unknown. */
  remainingToday: number | null;
  /** Overrides the button text, e.g. "Tentar novamente" on a failed Envio. */
  label?: string;
  busy?: boolean;
  disabled?: boolean;
  onConfirm: () => void;
}

export function SendConfirm({ templateTitle, count, sample, remainingToday, label, busy, disabled, onConfirm }: SendConfirmProps): React.ReactElement {
  return (
    <HoldToConfirm
      trigger={<>{busy && <Loader2 className="animate-spin" aria-hidden />}{label ?? sendLabel(count)}</>}
      triggerVariant="default"
      triggerSize="default"
      triggerClassName="w-full sm:w-auto"
      holdVariant="default"
      holdLabel="Segure para enviar"
      doneLabel="Enviando"
      contentClassName="w-[min(22rem,calc(100vw-2rem))]"
      disabled={disabled || busy}
      onConfirm={onConfirm}
      consequence={
        <div className="flex flex-col gap-3 text-sm">
          <p>
            O Modelo de mensagem <strong className="font-semibold">{templateTitle}</strong> vai para{" "}
            <strong className="font-semibold tabular-nums">{count} {count === 1 ? "Destinatário" : "Destinatários"}</strong>.
            Depois de começar, o envio pode ser pausado, mas as mensagens já enviadas não voltam.
          </p>
          {sample && (
            <div className="flex flex-col gap-1">
              <p className="text-xs text-muted-foreground">
                Exemplo: a mensagem para {sample.name ?? sample.phone}
              </p>
              <MessageBubble image={null}>
                <ExpandableText className="whitespace-pre-wrap text-[13px] leading-relaxed">{sample.text}</ExpandableText>
              </MessageBubble>
            </div>
          )}
          {remainingToday !== null && (
            <p className="tabular-nums">
              Limite de envio: restam {remainingToday} mensagens hoje; depois deste envio, {remainingAfterSend(remainingToday, count)}.
            </p>
          )}
        </div>
      }
    />
  );
}
