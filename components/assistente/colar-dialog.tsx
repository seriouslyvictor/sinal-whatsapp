"use client";

/**
 * Where the Operator pastes a list of Destinatários for the Assistente:
 * a WhatsApp group export, a list copied from an email, one person per line.
 * shadcn Dialog and Textarea, since it is a form control. The text stays in
 * the browser: the chat reads it with the existing parser, and only the lines
 * the parser could not read go to the model.
 */
import { useId, useState } from "react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { COLADA_LIMITS } from "@/lib/assistente-colada";

export function ColarDialog({
  open,
  onOpenChange,
  onRead,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Reads the text; returns the problem to show, or null when the list was taken. */
  onRead: (text: string) => string | null;
}): React.ReactElement {
  const id = useId();
  const [text, setText] = useState("");
  const [problem, setProblem] = useState<string | null>(null);

  function read() {
    const found = onRead(text);
    setProblem(found);
    if (!found) setText("");
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) setProblem(null);
        onOpenChange(next);
      }}
    >
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Colar a lista de Destinatários</DialogTitle>
          <DialogDescription>
            Cole os nomes e telefones como estiverem: do grupo de WhatsApp, de um e-mail ou um por linha. A lista vira
            uma tabela que você confere antes de seguir.
          </DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={`${id}-lista`}>Lista</Label>
          <Textarea
            id={`${id}-lista`}
            value={text}
            maxLength={COLADA_LIMITS.maxChars + 1}
            aria-invalid={problem !== null}
            aria-describedby={problem ? `${id}-problema` : `${id}-nota`}
            onChange={(event) => {
              setText(event.target.value);
              setProblem(null);
            }}
            placeholder={"João Silva 11 98765-4321\nMaria (mãe do Pedro) 11 91234-5678"}
            className="max-h-72 min-h-40 text-[13px]"
          />
          {problem ? (
            <p id={`${id}-problema`} role="alert" className="text-xs text-destructive-ink">
              {problem}
            </p>
          ) : (
            <p id={`${id}-nota`} className="text-xs text-muted-foreground">
              As linhas simples, com um nome e um telefone, são lidas aqui. Só as outras vão ao provedor de IA para o
              Assistente ler, com os nomes e telefones delas.
            </p>
          )}
        </div>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            Cancelar
          </Button>
          <Button type="button" disabled={text.trim() === ""} onClick={read}>
            Ler a lista
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
