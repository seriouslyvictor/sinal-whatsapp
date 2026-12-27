"use client";

// Incluir planilha (Excel/CSV): parse in the browser, detect the phone column the
// way the Envio wizard does, preview new / already listed / invalid, then confirm.

import { useEffect, useState } from "react";
import { AlertCircle, Loader2 } from "lucide-react";

import { SuccessCheck } from "@/components/feedback/success-check";
import { toast } from "@/components/feedback/toast";
import { ColumnSelect } from "@/components/envio/column-select";
import { SpreadsheetDropzone } from "@/components/envio/spreadsheet-dropzone";
import { Alert, AlertDescription } from "@/components/ui/alert";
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
import { buildImportPayload, importPreviewSummary } from "@/lib/blocklist-selection";
import { parseSpreadsheetFile } from "@/lib/spreadsheet-upload";
import type { BlocklistRow, ImportNumbersRequest, ImportNumbersResponse } from "@/types/blocklist";

interface ParsedSheet {
  fileName: string;
  headers: string[];
  data: Record<string, string>[];
  phoneColumn: string;
}

interface ImportSheetDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onImported: (rows: BlocklistRow[]) => void;
}

async function postImport(request: ImportNumbersRequest): Promise<ImportNumbersResponse> {
  const response = await fetch("/api/blocklist/import", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(request),
  });
  if (!response.ok) throw new Error("import failed");
  return (await response.json()) as ImportNumbersResponse;
}

export function ImportSheetDialog({ open, onOpenChange, onImported }: ImportSheetDialogProps): React.ReactElement {
  const [sheet, setSheet] = useState<ParsedSheet | null>(null);
  const [preview, setPreview] = useState<ImportNumbersResponse | null>(null);
  const [result, setResult] = useState<ImportNumbersResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const phoneColumn = sheet?.phoneColumn ?? "";

  // Dry run whenever the file or the chosen column changes.
  useEffect(() => {
    if (!sheet || sheet.phoneColumn === "") return;
    let stale = false;
    const phones = buildImportPayload(sheet.data, sheet.phoneColumn);
    postImport({ phones, dryRun: true })
      .then((response) => {
        if (!stale) setPreview(response);
      })
      .catch(() => {
        if (!stale) setError("Não foi possível conferir a planilha. Tente novamente.");
      })
      .finally(() => {
        if (!stale) setLoading(false);
      });
    return () => {
      stale = true;
    };
  }, [sheet, phoneColumn]);

  function reset(): void {
    setSheet(null);
    setPreview(null);
    setResult(null);
    setError(null);
    setLoading(false);
  }

  function handleOpenChange(next: boolean): void {
    if (confirming) return;
    if (!next) reset();
    onOpenChange(next);
  }

  async function handleFile(file: File): Promise<void> {
    setLoading(true);
    setError(null);
    setPreview(null);
    const parsed = await parseSpreadsheetFile(file);
    if (!parsed.ok) {
      setError(parsed.error);
      setLoading(false);
      return;
    }
    if (parsed.phoneColumn === "") setLoading(false);
    setSheet({
      fileName: parsed.fileName,
      headers: parsed.headers,
      data: parsed.rows,
      phoneColumn: parsed.phoneColumn,
    });
  }

  async function confirm(): Promise<void> {
    if (!sheet) return;
    setConfirming(true);
    setError(null);
    try {
      const response = await postImport({ phones: buildImportPayload(sheet.data, sheet.phoneColumn), dryRun: false });
      setResult(response);
      onImported(response.added);
      toast.success(
        response.newCount === 1 ? "1 número incluído na lista" : `${response.newCount} números incluídos na lista`,
      );
    } catch {
      setError("Não foi possível incluir os números. Nada foi alterado, tente novamente.");
    } finally {
      setConfirming(false);
    }
  }

  const invalid = (result ?? preview)?.invalid ?? [];
  const canConfirm = preview !== null && preview.newCount > 0 && !confirming && !loading;

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Incluir planilha</DialogTitle>
          <DialogDescription>
            Os números da planilha não vão receber avisos de nenhum Envio.
          </DialogDescription>
        </DialogHeader>

        {result ? (
          <div className="space-y-4">
            <SuccessCheck key="done" label="Planilha incluída" onDone={() => {}} durationMs={60000} />
            <p className="text-sm font-medium">{importPreviewSummary({ ...result, invalidCount: result.invalid.length })}</p>
            <p className="text-sm text-muted-foreground">
              {result.newCount === 1 ? "1 número foi incluído" : `${result.newCount} números foram incluídos`} como
              “Incluído pela equipe”.
            </p>
          </div>
        ) : (
          <div className="space-y-4">
            {!sheet && (
              <SpreadsheetDropzone
                id="blocklist-planilha-input"
                loading={loading}
                onFileSelect={handleFile}
              />
            )}

            {error && (
              <Alert variant="destructive">
                <AlertCircle />
                <AlertDescription>{error}</AlertDescription>
              </Alert>
            )}

            {sheet && (
              <>
                <div className="flex items-center justify-between gap-3 text-sm">
                  <span className="min-w-0 truncate">
                    {sheet.fileName}: {sheet.data.length} {sheet.data.length === 1 ? "linha" : "linhas"}
                  </span>
                  <button type="button" className="shrink-0 text-sm underline underline-offset-2" onClick={reset}>
                    Trocar planilha
                  </button>
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="blocklist-phone-column">Coluna do telefone</Label>
                  <ColumnSelect
                    id="blocklist-phone-column"
                    value={sheet.phoneColumn}
                    headers={sheet.headers}
                    invalid={sheet.phoneColumn === ""}
                    onChange={(column) => {
                      setPreview(null);
                      setError(null);
                      setLoading(column !== "");
                      setSheet({ ...sheet, phoneColumn: column });
                    }}
                  />
                  {sheet.phoneColumn === "" && (
                    <p role="alert" className="text-xs text-destructive">
                      Não encontramos a coluna do telefone. Escolha qual é.
                    </p>
                  )}
                </div>

                {loading && !preview && (
                  <p className="flex items-center gap-2 text-sm text-muted-foreground" role="status">
                    <Loader2 className="size-4 animate-spin motion-reduce:animate-none" aria-hidden /> Conferindo os números…
                  </p>
                )}

                {preview && (
                  <div className="space-y-2" aria-live="polite">
                    <p className="text-sm font-medium">
                      {importPreviewSummary({
                        newCount: preview.newCount,
                        duplicateCount: preview.duplicateCount,
                        invalidCount: preview.invalid.length,
                      })}
                    </p>
                    {invalid.length > 0 && (
                      <div className="space-y-1">
                        <p className="text-xs text-muted-foreground">Estas linhas não serão incluídas:</p>
                        <ul className="max-h-40 divide-y overflow-y-auto border text-xs">
                          {invalid.map((row) => (
                            <li key={row.rowNumber} className="flex flex-wrap gap-x-2 px-3 py-1.5">
                              <span className="font-medium tabular-nums">Linha {row.rowNumber}</span>
                              <span className="font-mono">{row.value}</span>
                              <span className="text-muted-foreground">{row.error}</span>
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}
                    {preview.newCount === 0 && (
                      <p className="text-xs text-muted-foreground">Não há números novos para incluir.</p>
                    )}
                  </div>
                )}
              </>
            )}
          </div>
        )}

        <DialogFooter>
          {result ? (
            <Button onClick={() => handleOpenChange(false)}>Fechar</Button>
          ) : (
            <>
              <Button variant="outline" onClick={() => handleOpenChange(false)} disabled={confirming}>
                Cancelar
              </Button>
              <Button onClick={() => void confirm()} disabled={!canConfirm}>
                {confirming && <Loader2 className="animate-spin motion-reduce:animate-none" aria-hidden />}
                {preview && preview.newCount > 0
                  ? `Incluir ${preview.newCount} ${preview.newCount === 1 ? "número" : "números"}`
                  : "Incluir"}
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
