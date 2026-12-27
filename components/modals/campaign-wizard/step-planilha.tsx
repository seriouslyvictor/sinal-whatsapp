"use client";

import { useState } from "react";
import { AlertCircle, Check } from "lucide-react";
import { cn } from "cn";

import { ColumnSelect } from "@/components/envio/column-select";
import { PhoneFixes } from "@/components/envio/phone-fixes";
import { RecipientSource } from "@/components/envio/recipient-source";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { Button } from "@/components/ui/button";
import { panel } from "@/components/templates/frame";
import {
  canAdvanceFromPlanilha,
  setCampoColumn,
  setCampoSharedValue,
  sharedValueMessage,
  spreadsheetLine,
  unmatchedCampoMessage,
  unmatchedCampos,
} from "@/lib/envio-wizard-view";
import { matchColumnsToCampos } from "@/lib/column-matching";
import { detectPhoneColumn } from "@/lib/phone-column-detector";
import { readRecipientList, type RecipientList } from "@/lib/recipient-list";
import { SHARED_VALUE_MAX_LENGTH } from "@/lib/shared-value";
import { parseSpreadsheetFile } from "@/lib/spreadsheet-upload";
import type { PlanilhaState, SharedValues } from "@/types/envio";

/** Stands in for the file name of a list written in place. */
const WRITTEN_LIST = "Lista escrita";

export type { PlanilhaState };

interface StepPlanilhaProps {
  campos: string[];
  value: PlanilhaState | null;
  /** Shared Values to start from when a Planilha is loaded (a handoff, or before Trocar planilha). */
  initialSharedValues?: SharedValues;
  onChange: (value: PlanilhaState | null) => void;
  onNext: () => void;
  onBack: () => void;
}

export function StepPlanilha({
  campos,
  value,
  initialSharedValues = {},
  onChange,
  onNext,
  onBack,
}: StepPlanilhaProps): React.ReactElement {
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  /** Starts the step over with new Destinatários, keeping the Shared Values already given. */
  function start(source: string, list: RecipientList): void {
    onChange({
      ...list,
      fileName: source,
      phoneColumn: detectPhoneColumn(list.rows, list.headers).columnName ?? "",
      columnMapping: matchColumnsToCampos(campos, list.headers),
      sharedValues: value?.sharedValues ?? initialSharedValues,
    });
  }

  function handleText(text: string): void {
    const list = readRecipientList(text);
    setError(list.rows.length ? null : "Não há ninguém nesta lista. Escreva um nome e um telefone por linha.");
    if (list.rows.length) start(WRITTEN_LIST, list);
  }

  async function handleFile(file: File): Promise<void> {
    setIsLoading(true);
    setError(null);
    try {
      const parsed = await parseSpreadsheetFile(file);
      if (!parsed.ok) {
        setError(parsed.error);
        return;
      }
      start(parsed.fileName, { headers: parsed.headers, rows: parsed.rows });
    } finally {
      setIsLoading(false);
    }
  }

  const unmatched = value ? unmatchedCampos(campos, value.columnMapping, value.headers, value.sharedValues) : [];
  const canAdvance =
    value !== null &&
    canAdvanceFromPlanilha({
      rowCount: value.rows.length,
      headers: value.headers,
      phoneColumn: value.phoneColumn,
      unmatched,
    });

  const written = value?.fileName === WRITTEN_LIST;
  const waitingShared = Object.entries(initialSharedValues);

  return (
    <div className="space-y-6">
      {!value && waitingShared.length > 0 && (
        <div className={cn(panel, "space-y-1 p-4")}>
          <p className="text-sm font-medium">Mesmo valor para todos</p>
          <ul className="text-sm text-neutral-700 dark:text-neutral-300">
            {waitingShared.map(([campo, shared]) => (
              <li key={campo}>
                Campo <span className="font-mono">{campo}</span>:{" "}
                {shared.trim() ? shared : <span className="text-neutral-500">a preencher</span>}
              </li>
            ))}
          </ul>
          <p className="text-xs text-neutral-600 dark:text-neutral-400">
            Traga os Destinatários abaixo. Depois você pode mudar estes valores.
          </p>
        </div>
      )}
      {!value && (
        <RecipientSource loading={isLoading} onFile={handleFile} onText={handleText} />
      )}

      {error && (
        <Alert variant="destructive">
          <AlertCircle className="h-4 w-4" />
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}

      {value && (
        <>
          <Alert className="border-green-200 bg-green-50 dark:border-green-800 dark:bg-green-950">
            <Check className="h-4 w-4 text-green-600 dark:text-green-400" />
            <AlertDescription className="flex items-center justify-between gap-3 text-green-800 dark:text-green-300">
              <span>
                {value.fileName}: {value.rows.length} {value.rows.length === 1 ? "linha" : "linhas"}
              </span>
              <button
                type="button"
                className="text-sm underline underline-offset-2"
                onClick={() => onChange(null)}
              >
                {written ? "Refazer a lista" : "Trocar planilha"}
              </button>
            </AlertDescription>
          </Alert>

          <div className={cn(panel, "space-y-4 p-4")}>
            <div className="space-y-2">
              <Label htmlFor="phone-column">Coluna do telefone</Label>
              <ColumnSelect
                id="phone-column"
                value={value.phoneColumn}
                headers={value.headers}
                invalid={value.phoneColumn === ""}
                onChange={(column) => onChange({ ...value, phoneColumn: column })}
              />
              {value.phoneColumn === "" && (
                <p role="alert" className="text-xs text-red-600 dark:text-red-400">
                  Não encontramos a coluna do telefone. Escolha qual é.
                </p>
              )}
            </div>

            {campos.length > 0 && (
              <div className="space-y-3">
                <p className="text-sm font-medium">Como preencher cada Campo da mensagem</p>
                {campos.map((campo) => {
                  const missing = unmatched.includes(campo);
                  const shared = value.sharedValues[campo];
                  return (
                    <div key={campo} className="space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <Label htmlFor={`campo-${campo}`}>
                          Campo <span className="font-mono">{campo}</span>
                        </Label>
                        <ToggleGroup
                          type="single"
                          size="sm"
                          variant="outline"
                          spacing={0}
                          aria-label={`Como preencher o Campo ${campo}`}
                          className="w-full sm:w-auto"
                          value={shared === undefined ? "coluna" : "mesmo-valor"}
                          onValueChange={(mode) => {
                            if (!mode) return;
                            onChange({
                              ...value,
                              sharedValues: setCampoSharedValue(
                                value.sharedValues,
                                campo,
                                mode === "mesmo-valor" ? (shared ?? "") : null,
                              ),
                            });
                          }}
                        >
                          <ToggleGroupItem value="coluna" className="h-auto min-h-8 flex-1 basis-0 py-1.5 whitespace-normal">Coluna da Planilha</ToggleGroupItem>
                          <ToggleGroupItem value="mesmo-valor" className="h-auto min-h-8 flex-1 basis-0 py-1.5 whitespace-normal">Mesmo valor para todos</ToggleGroupItem>
                        </ToggleGroup>
                      </div>
                      {shared !== undefined ? (
                        <>
                          <Input
                            id={`campo-${campo}`}
                            value={shared}
                            aria-invalid={missing}
                            aria-describedby={`campo-${campo}-ajuda`}
                            placeholder="Ex.: 15/12, 19h, Auditório"
                            onChange={(e) =>
                              onChange({
                                ...value,
                                sharedValues: setCampoSharedValue(value.sharedValues, campo, e.target.value),
                              })
                            }
                          />
                          {missing ? (
                            <p id={`campo-${campo}-ajuda`} role="alert" className="text-xs text-red-600 dark:text-red-400">
                              {sharedValueMessage(campo, shared)}.
                            </p>
                          ) : (
                            <p id={`campo-${campo}-ajuda`} className="text-xs text-neutral-600 dark:text-neutral-400">
                              Todos os Destinatários recebem este valor. Até {SHARED_VALUE_MAX_LENGTH} caracteres, em uma linha.
                            </p>
                          )}
                        </>
                      ) : (
                        <>
                          <ColumnSelect
                            id={`campo-${campo}`}
                            value={value.columnMapping[campo] ?? ""}
                            headers={value.headers}
                            invalid={missing}
                            onChange={(column) =>
                              onChange({
                                ...value,
                                columnMapping: setCampoColumn(value.columnMapping, campo, column),
                              })
                            }
                          />
                          {missing && (
                            <p role="alert" className="text-xs text-red-600 dark:text-red-400">
                              {unmatchedCampoMessage(campo)}. Escolha a coluna correta ou use Mesmo valor para todos.
                            </p>
                          )}
                        </>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {value.phoneColumn && (
            <PhoneFixes
              key={value.phoneColumn}
              rows={value.rows}
              phoneColumn={value.phoneColumn}
              nameColumn={value.headers.find((header) => /\bnome\b/i.test(header))}
              lineOf={(index) => (written ? index + 1 : spreadsheetLine(index))}
              onFix={(index, phone) => {
                const rows = value.rows.slice();
                rows[index] = { ...rows[index], [value.phoneColumn]: phone };
                onChange({ ...value, rows });
              }}
            />
          )}
        </>
      )}

      <div className="flex flex-col justify-end gap-3 sm:flex-row">
        <Button type="button" variant="outline" onClick={onBack}>
          Voltar
        </Button>
        <Button type="button" disabled={!canAdvance} onClick={onNext}>
          Continuar
        </Button>
      </div>
    </div>
  );
}
