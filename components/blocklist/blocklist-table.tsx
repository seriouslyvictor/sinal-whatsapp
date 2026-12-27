"use client";

// The "Não enviar para" rows. Selection, removal and what is animating live in
// the parent (blocklist-manager); this only draws them.

import { Trash2 } from "lucide-react";
import { cn } from "cn";

import { ExpandableText } from "@/components/expandable-text";
import { SuccessCheck } from "@/components/feedback/success-check";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { SelectionState } from "@/lib/blocklist-selection";
import type { BlocklistRow } from "@/types/blocklist";

export type BlocklistTableProps = {
  /** Rows to show (already filtered). */
  rows: BlocklistRow[];
  totalCount: number;
  selected: ReadonlySet<string>;
  selectionState: SelectionState;
  onToggleRow: (id: string) => void;
  onToggleAll: () => void;
  onRemoveRow: (row: BlocklistRow) => void;
  /** The row that was just included. */
  highlightId: string | null;
  onHighlightDone: () => void;
  /** Rows on their way out. */
  exitingIds: ReadonlySet<string>;
  emptyTitle: string;
  emptyMessage: string;
};

export function BlocklistTable(props: BlocklistTableProps) {
  const { rows, totalCount, selected, selectionState, highlightId, exitingIds } = props;

  if (rows.length === 0) {
    const searching = totalCount > 0;
    return (
      <div className="border border-dashed px-6 py-16 text-center">
        <p className="font-semibold">{searching ? "Nenhum número encontrado" : props.emptyTitle}</p>
        <p className="mx-auto mt-1 max-w-sm text-sm text-muted-foreground">
          {searching ? "Confira os dígitos digitados na busca." : props.emptyMessage}
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-2">
      <div className="max-h-[65dvh] overflow-y-auto border">
        <Table aria-label="Números que não recebem avisos" className="min-w-[36rem]">
          <TableHeader>
            <TableRow>
              <TableHead className="w-12">
                <Checkbox
                  aria-label="Selecionar todos os números exibidos"
                  checked={selectionState === "some" ? "indeterminate" : selectionState === "all"}
                  onCheckedChange={props.onToggleAll}
                />
              </TableHead>
              <TableHead>Número</TableHead>
              <TableHead>Como entrou na lista</TableHead>
              <TableHead>Desde</TableHead>
              <TableHead className="w-12">
                <span className="sr-only">Remover</span>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((row) => (
              <TableRow
                key={row.id}
                data-state={selected.has(row.id) ? "selected" : undefined}
                className={cn(exitingIds.has(row.id) && "pointer-events-none opacity-0 duration-200 motion-reduce:transition-none")}
              >
                <TableCell>
                  <Checkbox
                    aria-label={`Selecionar ${row.phone}`}
                    checked={selected.has(row.id)}
                    onCheckedChange={() => props.onToggleRow(row.id)}
                  />
                </TableCell>
                <TableCell className="font-medium tabular-nums">
                  {row.phone}
                  {row.id === highlightId && (
                    <span className="ml-2 inline-block align-middle">
                      <SuccessCheck label="Incluído" onDone={props.onHighlightDone} boxSize={16} boxRadius={4} fontSize={12} />
                    </span>
                  )}
                </TableCell>
                <TableCell className="whitespace-normal">
                  {row.source}
                  {row.reason && <ExpandableText className="text-xs text-muted-foreground">Motivo: {row.reason}</ExpandableText>}
                </TableCell>
                <TableCell className="tabular-nums text-muted-foreground">{row.addedAt}</TableCell>
                <TableCell>
                  <Button variant="ghost" size="icon-sm" aria-label={`Remover ${row.phone}`} onClick={() => props.onRemoveRow(row)}>
                    <Trash2 />
                  </Button>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
      <p aria-live="polite" className="text-xs text-muted-foreground">
        {rows.length !== totalCount
          ? `${rows.length} de ${totalCount} números`
          : `${totalCount} ${totalCount === 1 ? "número" : "números"}`}
      </p>
    </div>
  );
}
