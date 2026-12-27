"use client";

import { useState } from "react";

import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { phoneIssue } from "@/lib/phone-issue";
import type { ContactRow } from "@/types/envio";

type PhoneFixesProps = {
  rows: ContactRow[];
  phoneColumn: string;
  nameColumn?: string;
  /** The line the Operator sees in their own list. */
  lineOf: (rowIndex: number) => number;
  onFix: (rowIndex: number, phone: string) => void;
};

/**
 * The phones that would be left out, each with its reason and a field to fix
 * it. The list is taken once, so a row stays put while it is being typed in:
 * give the component a new `key` when the rows or the phone column change.
 */
export function PhoneFixes({ rows, phoneColumn, nameColumn, lineOf, onFix }: PhoneFixesProps): React.ReactElement | null {
  const [listed] = useState(() => rows.flatMap((row, index) => (phoneIssue(row[phoneColumn] ?? "") ? [index] : [])));
  if (listed.length === 0) return null;

  const pending = listed.filter((index) => phoneIssue(rows[index]?.[phoneColumn] ?? "")).length;

  return (
    <section aria-labelledby="telefones-a-corrigir" className="space-y-2">
      <h3 id="telefones-a-corrigir" className="text-sm font-medium">Telefones a corrigir</h3>
      <p role="status" className="text-sm text-muted-foreground">
        {pending === 0
          ? "Tudo certo, todos vão receber."
          : pending === 1
            ? "Falta 1. Se continuar assim, essa pessoa fica de fora do Envio."
            : `Faltam ${pending}. Se continuar assim, essas pessoas ficam de fora do Envio.`}
      </p>
      <div className="max-h-80 overflow-y-auto border">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Linha</TableHead>
              <TableHead>Destinatário</TableHead>
              <TableHead>Telefone</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {listed.map((index) => {
              const phone = rows[index]?.[phoneColumn] ?? "";
              const issue = phoneIssue(phone);
              const name = (nameColumn && rows[index]?.[nameColumn]?.trim()) || "Sem nome";
              return (
                <TableRow key={index}>
                  <TableCell className="tabular-nums">{lineOf(index)}</TableCell>
                  <TableCell className="max-w-40 truncate">{name}</TableCell>
                  <TableCell>
                    <Input
                      inputMode="tel"
                      value={phone}
                      aria-label={`Telefone de ${name}, linha ${lineOf(index)}`}
                      aria-invalid={issue !== null}
                      aria-describedby={`telefone-${index}`}
                      onChange={(event) => onFix(index, event.target.value)}
                    />
                    <span id={`telefone-${index}`} className={issue ? "text-xs text-destructive" : "text-xs text-muted-foreground"}>
                      {issue ?? "pronto"}
                    </span>
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </div>
    </section>
  );
}
