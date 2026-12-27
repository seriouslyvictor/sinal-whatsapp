"use client";

import { useState } from "react";

import { SpreadsheetDropzone } from "@/components/envio/spreadsheet-dropzone";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { IS_DEMO } from "@/lib/demo/config";

type RecipientSourceProps = {
  loading: boolean;
  onFile: (file: File) => void | Promise<void>;
  onText: (text: string) => void;
};

/** Where the Destinatários come from: a Planilha, or a short list typed in place. */
export function RecipientSource({ loading, onFile, onText }: RecipientSourceProps): React.ReactElement {
  const [text, setText] = useState("");

  return (
    <div className="space-y-3">
      <SpreadsheetDropzone id="planilha-input" loading={loading} onFileSelect={onFile} />
      {IS_DEMO && (
        <Button type="button" variant="outline" disabled={loading} onClick={() => void import("@/lib/demo/sample-planilha").then((demo) => onFile(demo.samplePlanilha()))}>
          Usar a planilha de exemplo
        </Button>
      )}
      <Collapsible>
        <CollapsibleTrigger asChild>
          <Button type="button" variant="link" className="h-auto px-0">
            Não tem planilha? Escreva a lista
          </Button>
        </CollapsibleTrigger>
        <CollapsibleContent>
          <form
            className="space-y-2 pt-2"
            onSubmit={(event) => {
              event.preventDefault();
              onText(text);
            }}
          >
            <Label htmlFor="lista-escrita">Uma pessoa por linha, com nome e telefone</Label>
            <Textarea
              id="lista-escrita"
              rows={6}
              value={text}
              aria-describedby="lista-escrita-ajuda"
              onChange={(event) => setText(event.target.value)}
            />
            <p id="lista-escrita-ajuda" className="text-xs text-muted-foreground">
              Exemplo: Rita Alves 31 98412-7306. Células copiadas de uma planilha também servem.
            </p>
            <Button type="submit" variant="outline" disabled={text.trim() === ""}>
              Usar esta lista
            </Button>
          </form>
        </CollapsibleContent>
      </Collapsible>
    </div>
  );
}
