"use client";

// <ReleaseNumberDialog phone="5511987654300" busy={busy} onRelease={release} />
// Unpairing is rare and stops all sending, so it sits behind a quiet link, a
// modal that spells out the consequences, the number's last four digits and a
// Hold Button.

import { useId, useState } from "react";
import { HugeiconsIcon } from "@hugeicons/react";
import { Unlink03Icon } from "@hugeicons/core-free-icons";
import HoldButton from "@/components/react-bits/hold-button";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger } from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { connectionDisplayNumber } from "@/lib/connection-display";
import { confirmsPhone } from "@/lib/sender-number-feedback";

type ReleaseOutcome = { ok: true; unlinked: boolean } | { ok: false; message: string };

export function ReleaseNumberDialog({ phone, busy, onRelease, onReleased }: { phone: string; busy: boolean; onRelease: (phone: string) => Promise<ReleaseOutcome>; onReleased: (unlinked: boolean) => void }) {
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState("");
  const [error, setError] = useState<string | null>(null);
  // Remounts the Hold Button after a failure so it can be held again.
  const [attempt, setAttempt] = useState(0);
  const fieldId = useId();
  const display = connectionDisplayNumber(phone) ?? `+${phone}`;
  const confirmed = confirmsPhone(typed, phone);

  function change(next: boolean) {
    if (busy) return;
    setOpen(next);
    if (!next) { setTyped(""); setError(null); }
  }

  async function confirm() {
    setError(null);
    const outcome = await onRelease(phone);
    if (!outcome.ok) { setError(outcome.message); setAttempt(value => value + 1); return; }
    setOpen(false); setTyped("");
    onReleased(outcome.unlinked);
  }

  return (
    <AlertDialog open={open} onOpenChange={change}>
      <AlertDialogTrigger asChild>
        <Button variant="outline" size="sm" className="text-muted-foreground hover:text-destructive">
          <HugeiconsIcon icon={Unlink03Icon} data-icon="inline-start" />
          Desconectar número
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent onOpenAutoFocus={event => { event.preventDefault(); document.getElementById(fieldId)?.focus(); }}>
        <AlertDialogHeader>
          <AlertDialogTitle>Desconectar o Número de envio?</AlertDialogTitle>
          <AlertDialogDescription>{display} deixará de enviar mensagens por este aplicativo.</AlertDialogDescription>
        </AlertDialogHeader>
        <ul className="flex list-disc flex-col gap-1.5 pl-5 text-sm text-muted-foreground">
          <li>Para voltar a enviar, conecte este ou outro número.</li>
          <li>Envios pausados com este número só poderão ser retomados se ele for conectado de novo.</li>
          <li>Confirmações de entrega e leitura das mensagens já enviadas deixam de ser atualizadas.</li>
          <li>O limite diário de envios vale para o aplicativo inteiro. Trocar de número não libera novos envios hoje.</li>
        </ul>
        <Field data-invalid={typed.length >= 4 && !confirmed}>
          <FieldLabel htmlFor={fieldId}>Digite os 4 últimos dígitos do número</FieldLabel>
          <Input id={fieldId} inputMode="numeric" autoComplete="off" maxLength={4} value={typed} onChange={event => setTyped(event.target.value.replace(/\D/g, ""))} disabled={busy} aria-invalid={typed.length >= 4 && !confirmed} className="w-24 text-center font-mono tracking-widest" />
          <FieldDescription>O botão abaixo é liberado quando os dígitos conferem.</FieldDescription>
        </Field>
        {error && <Alert variant="destructive" role="alert"><AlertDescription>{error}</AlertDescription></Alert>}
        <AlertDialogFooter>
          <AlertDialogCancel disabled={busy}>Cancelar</AlertDialogCancel>
          <HoldButton key={attempt} variant="destructive" size="sm" disabled={!confirmed || busy} doneLabel="Desconectando…" resetAfter={0} onHold={() => void confirm()}>
            {busy ? "Desconectando…" : "Segure para desconectar"}
          </HoldButton>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
