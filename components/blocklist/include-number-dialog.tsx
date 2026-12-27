"use client";

// Incluir número: phone validated as you type, optional Motivo. A number that is
// already on the list is reported inline, not as an error.

import { useState } from "react";
import { Loader2 } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { toast } from "@/components/feedback/toast";
import { validatePhone } from "@/lib/phone-validator";
import type { BlocklistRow, IncludeNumberResponse } from "@/types/blocklist";

interface IncludeNumberDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onAdded: (row: BlocklistRow) => void;
}

export function IncludeNumberDialog({ open, onOpenChange, onAdded }: IncludeNumberDialogProps): React.ReactElement {
  const [phone, setPhone] = useState("");
  const [reason, setReason] = useState("");
  const [touched, setTouched] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);
  const [duplicate, setDuplicate] = useState(false);
  const [busy, setBusy] = useState(false);

  const digitCount = phone.replace(/\D/g, "").length;
  const validation = phone.trim() === "" ? null : validatePhone(phone);
  const localError = validation && !validation.isValid && (touched || digitCount >= 10) ? validation.error ?? "Número inválido" : null;
  const error = localError ?? serverError;

  function reset(): void {
    setPhone("");
    setReason("");
    setTouched(false);
    setServerError(null);
    setDuplicate(false);
  }

  function handleOpenChange(next: boolean): void {
    if (busy) return;
    if (!next) reset();
    onOpenChange(next);
  }

  async function submit(event: React.FormEvent): Promise<void> {
    event.preventDefault();
    if (!validation?.isValid) {
      setTouched(true);
      return;
    }
    setBusy(true);
    setServerError(null);
    setDuplicate(false);
    try {
      const response = await fetch("/api/blocklist", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ phone, reason: reason.trim() || undefined }),
      });
      const body = (await response.json()) as IncludeNumberResponse | { error: string };
      if ("status" in body && body.status === "added") {
        onAdded(body.row);
        reset();
        onOpenChange(false);
      } else if ("status" in body && body.status === "duplicate") {
        setDuplicate(true);
      } else if ("status" in body && body.status === "invalid") {
        setServerError(body.error);
      } else {
        throw new Error("unexpected response");
      }
    } catch {
      toast.error("Não foi possível incluir o número", { description: "Tente novamente." });
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="sm:max-w-md">
        <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
          <DialogHeader>
            <DialogTitle>Incluir número</DialogTitle>
            <DialogDescription>
              Este número não vai receber avisos de nenhum Envio.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-1.5">
            <Label htmlFor="incluir-telefone">Número com DDD</Label>
            <Input
              id="incluir-telefone"
              type="tel"
              inputMode="tel"
              autoComplete="off"
              autoFocus
              placeholder="(11) 98765-4321"
              value={phone}
              aria-invalid={error || duplicate ? true : undefined}
              aria-describedby="incluir-telefone-msg"
              onChange={(e) => {
                setPhone(e.target.value);
                setServerError(null);
                setDuplicate(false);
              }}
              onBlur={() => setTouched(true)}
            />
            <p
              id="incluir-telefone-msg"
              role={error || duplicate ? "alert" : undefined}
              className={error ? "text-xs text-destructive" : "text-xs text-muted-foreground"}
            >
              {error ?? (duplicate ? "Este número já está na lista." : validation?.isValid ? "Número válido." : "Informe o DDD e o número.")}
            </p>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="incluir-motivo">Motivo (opcional)</Label>
            <Input
              id="incluir-motivo"
              maxLength={200}
              placeholder="Ex.: Pediu por telefone para não receber"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          </div>

          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => handleOpenChange(false)} disabled={busy}>
              Cancelar
            </Button>
            <Button type="submit" disabled={busy || !validation?.isValid}>
              {busy && <Loader2 className="animate-spin motion-reduce:animate-none" aria-hidden />}
              Incluir
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
