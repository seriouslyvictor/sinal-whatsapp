"use client";

/**
 * The Planilha in the Assistente chat: the Destinatários exactly as read, with
 * the column-to-Campo matching visible and editable. The Operator's edits win:
 * the chat applies the model's matching only to what they did not set here.
 * Nothing is sent from here: Confira runs every check. A pasted list uses the
 * same card, with the rows the model read marked and the lines nobody could
 * place listed.
 */
import { useId, useState } from "react";
import { cn } from "cn";

import { ChatCard, FieldError, FieldHint } from "@/components/assistente/card-parts";
import { ColumnSelect } from "@/components/envio/column-select";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { planilhaStatus } from "@/lib/assistente-planilha";
import { phoneIssue } from "@/lib/phone-issue";
import type { HandoffPlanilha, SharedValues } from "@/types/envio";

export function PlanilhaCard({
  planilha,
  campos,
  sharedValues,
  locked,
  onCellChange,
  onPhoneColumnChange,
  onCampoColumnChange,
  onOpen,
  lidasPeloAssistente,
  naoLidas = [],
  lendo = false,
}: {
  planilha: HandoffPlanilha;
  /** The Modelo's Campos, in order. */
  campos: string[];
  /** Campos on Mesmo valor para todos, from the Modelo's card: they need no column. */
  sharedValues: SharedValues;
  /** While a reply streams. */
  locked: boolean;
  onCellChange: (rowIndex: number, header: string, value: string) => void;
  onPhoneColumnChange: (column: string) => void;
  onCampoColumnChange: (campo: string, column: string) => void;
  onOpen: () => void;
  /** Per row, for a pasted list: read by the Assistente, so the Operator checks it. */
  lidasPeloAssistente?: readonly boolean[];
  /** Pasted lines that did not become a Destinatário, as pasted. */
  naoLidas?: readonly string[];
  /** The Assistente is still reading pasted lines. */
  lendo?: boolean;
}): React.ReactElement {
  const cardId = useId();
  const id = (field: string) => `${cardId}-${field}`;
  const status = planilhaStatus(planilha, campos, sharedValues);
  const fromPlanilha = campos.filter((campo) => sharedValues[campo] === undefined);
  const fills = (header: string) => [
    ...(header === planilha.phoneColumn ? ["telefone"] : []),
    ...fromPlanilha.filter((campo) => planilha.columnMapping[campo] === header).map((campo) => `{{${campo}}}`),
  ];
  const count = planilha.rows.length;
  const marked = lidasPeloAssistente?.filter(Boolean).length ?? 0;
  // Rows the Assistente read are checked by the Operator before Confira: a model can misread a name or a line.
  const [checked, setChecked] = useState(false);
  const mustCheck = marked > 0 && !checked;

  const next = mustCheck
    ? "Confira as linhas em destaque e marque que conferiu para seguir."
    : status.invalidPhones === 1
      ? "1 número inválido não será enviado. Corrija na tabela ou siga sem ele."
      : status.invalidPhones > 1
        ? `${status.invalidPhones} números inválidos não serão enviados. Corrija na tabela ou siga sem eles.`
        : status.ready
          ? "Tudo combinado. O Confira mostra cada mensagem antes de enviar."
          : "Combine a coluna do telefone e cada Campo para seguir.";

  return (
    <ChatCard
      title={`Planilha: ${planilha.fileName}`}
      description={
        <>
          <p>
            {count} {count === 1 ? "Destinatário" : "Destinatários"}, exatamente como foram lidos. Corrija o que
            precisar aqui: o que você muda vale mais que a sugestão do Assistente.
          </p>
          {marked > 0 && (
            <p className="font-medium text-foreground">
              {marked === 1
                ? "1 linha marcada foi lida pelo Assistente. Confira o nome e o telefone dela."
                : `${marked} linhas marcadas foram lidas pelo Assistente. Confira o nome e o telefone de cada uma.`}
            </p>
          )}
          {lendo && (
            <p aria-live="polite">O Assistente está lendo as linhas que não estavam no formato nome e telefone.</p>
          )}
        </>
      }
      footer={
        <>
          <p className="mr-auto text-sm text-muted-foreground" aria-live="polite">
            {next}
          </p>
          <Button size="sm" disabled={locked || lendo || mustCheck || !status.ready} onClick={onOpen}>
            Abrir no Confira
          </Button>
        </>
      }
    >
      <fieldset disabled={locked} className="grid min-w-0 gap-4">
        <legend className="sr-only">Como a Planilha preenche a mensagem</legend>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="grid min-w-0 content-start gap-1.5">
            <Label htmlFor={id("telefone")}>Coluna do telefone</Label>
            <ColumnSelect
              id={id("telefone")}
              value={planilha.phoneColumn}
              headers={planilha.headers}
              invalid={status.phoneMissing}
              onChange={onPhoneColumnChange}
            />
            {status.phoneMissing && <FieldError messages={["Não encontramos a coluna do telefone. Escolha qual é."]} />}
          </div>
          {campos.map((campo) => {
            const shared = sharedValues[campo];
            const missing = status.unmatched.includes(campo);
            const fieldId = id(`campo-${campo}`);
            return (
              <div key={campo} className="grid min-w-0 content-start gap-1.5">
                <Label htmlFor={fieldId}>
                  Campo <code>{campo}</code>
                </Label>
                {shared !== undefined ? (
                  <p id={fieldId} className="truncate py-2 text-sm">
                    Mesmo valor para todos: {shared}
                  </p>
                ) : (
                  <ColumnSelect
                    id={fieldId}
                    value={planilha.columnMapping[campo] ?? ""}
                    headers={planilha.headers}
                    invalid={missing}
                    onChange={(column) => onCampoColumnChange(campo, column)}
                  />
                )}
                {missing && (
                  <FieldError messages={["Escolha a coluna, ou escreva um Mesmo valor para todos no Modelo acima."]} />
                )}
              </div>
            );
          })}
        </div>

        {/* The rows can be many: they scroll, so the action below stays in view. */}
        <div className="max-h-80 overflow-auto border">
          <Table aria-label={`Destinatários da Planilha ${planilha.fileName}`}>
            <TableHeader>
              <TableRow>
                <TableHead>
                  <span className="sr-only">Linha</span>
                </TableHead>
                {planilha.headers.map((header) => (
                  <TableHead key={header} title={header}>
                    {header}
                    {fills(header).map((tag) => (
                      <code key={tag} className="block text-xs font-normal text-primary normal-case">
                        {tag}
                      </code>
                    ))}
                  </TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {planilha.rows.map((row, rowIndex) => {
                const read = lidasPeloAssistente?.[rowIndex] === true;
                return (
                  <TableRow key={rowIndex} className={cn(read && "bg-warning/15")}>
                    <TableCell className="text-muted-foreground tabular-nums">
                      {rowIndex + 1}
                      {read && (
                        <Badge variant="outline" title="Lida pelo Assistente: confira" className="ml-2">
                          Assistente
                        </Badge>
                      )}
                    </TableCell>
                    {planilha.headers.map((header) => {
                      const value = row[header] ?? "";
                      const problem = header === planilha.phoneColumn ? phoneIssue(value) : null;
                      return (
                        <TableCell key={header}>
                          <Input
                            aria-label={`${header}, linha ${rowIndex + 1}`}
                            aria-invalid={problem !== null}
                            title={problem ? `Este número não será enviado: ${problem}` : undefined}
                            value={value}
                            onChange={(event) => onCellChange(rowIndex, header, event.target.value)}
                            className="min-w-36"
                          />
                        </TableCell>
                      );
                    })}
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </div>

        {marked > 0 && (
          <Label htmlFor={id("conferi")} className="flex items-start gap-3 bg-warning/15 p-3 font-normal">
            <Checkbox id={id("conferi")} checked={checked} onCheckedChange={(value) => setChecked(value === true)} />
            {marked === 1
              ? "Conferi a linha em destaque, lida pelo Assistente: o nome e o telefone estão certos."
              : `Conferi as ${marked} linhas em destaque, lidas pelo Assistente: os nomes e os telefones estão certos.`}
          </Label>
        )}

        {naoLidas.length > 0 && (
          <div className="grid gap-1.5">
            <p className="text-sm font-semibold">
              {naoLidas.length === 1 ? "1 linha não virou Destinatário" : `${naoLidas.length} linhas não viraram Destinatário`}
            </p>
            <FieldHint>
              Sem um telefone claro de alguém, ou com um telefone que não está no texto. Diga no chat de quem é, ou mande
              numa Planilha.
            </FieldHint>
            <ul aria-label="Linhas não lidas" className="max-h-32 list-inside list-disc overflow-y-auto text-sm">
              {naoLidas.map((linha, index) => (
                <li key={index}>{linha}</li>
              ))}
            </ul>
          </div>
        )}
      </fieldset>
    </ChatCard>
  );
}
