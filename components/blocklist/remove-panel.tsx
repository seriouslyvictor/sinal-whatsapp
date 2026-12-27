"use client";

// Confirmation for removing numbers from Não enviar para: a Hold Button, preceded
// by the opt-out warning and a required justification when any number is a
// "Pediu para não receber". Used in the sticky bar and in the single-row dialog.

import { useId, useState } from "react";
import { AlertCircle, TriangleAlert } from "lucide-react";

import HoldButton from "@/components/react-bits/hold-button";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { isJustificationValid } from "@/lib/blocklist-selection";

interface RemovePanelProps {
  count: number;
  optOutCount: number;
  /** Message from the server (e.g. justification_required), shown inline. */
  error?: string | null;
  busy?: boolean;
  onConfirm: (justification: string) => void;
}

export function optOutWarning(count: number, optOutCount: number): string {
  if (count === 1) {
    return "Esta pessoa pediu para não receber avisos. Só remova se o Destinatário pediu, de forma clara, para voltar a receber, por exemplo em uma Nova matrícula com autorização de WhatsApp.";
  }
  const who =
    optOutCount === count
      ? `Os ${count} números selecionados pediram`
      : optOutCount === 1
        ? "1 dos números selecionados pediu"
        : `${optOutCount} dos números selecionados pediram`;
  return `${who} para não receber avisos. Só remova se cada Destinatário pediu, de forma clara, para voltar a receber, por exemplo em uma Nova matrícula com autorização de WhatsApp. Uma justificativa vale para todos.`;
}

export function RemovePanel({ count, optOutCount, error, busy = false, onConfirm }: RemovePanelProps): React.ReactElement {
  const fieldId = useId();
  const [justification, setJustification] = useState("");
  const valid = isJustificationValid(optOutCount, justification);

  return (
    <div className="flex flex-col gap-3">
      {optOutCount > 0 && (
        <>
          <Alert variant="destructive">
            <TriangleAlert />
            <AlertDescription>{optOutWarning(count, optOutCount)}</AlertDescription>
          </Alert>
          <div className="space-y-1.5">
            <Label htmlFor={fieldId}>Justificativa (obrigatória)</Label>
            <Textarea
              id={fieldId}
              value={justification}
              maxLength={500}
              aria-invalid={error ? true : undefined}
              placeholder="Ex.: Nova matrícula com autorização de WhatsApp"
              onChange={(e) => setJustification(e.target.value)}
            />
          </div>
        </>
      )}
      {error && (
        <p role="alert" className="flex items-center gap-1.5 text-xs text-destructive">
          <AlertCircle className="size-3.5 shrink-0" />
          {error}
        </p>
      )}
      <HoldButton
        variant="destructive"
        size="sm"
        disabled={!valid || busy}
        doneLabel="Removido"
        onHold={() => onConfirm(justification.trim())}
        className="w-full sm:w-auto"
      >
        {count === 1 ? "Segure para remover" : `Segure para remover ${count}`}
      </HoldButton>
      {optOutCount > 0 && !valid && (
        <p className="text-xs text-muted-foreground">Escreva a justificativa para liberar o botão.</p>
      )}
    </div>
  );
}
