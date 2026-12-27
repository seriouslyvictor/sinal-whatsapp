"use client";

// The manageable "Não enviar para" list: search, Incluir número / planilha, row
// and batch removal. All reads and writes go through the /api/blocklist routes;
// the table stays in sync from local state, with no page reload.

import dynamic from "next/dynamic";
import { useMemo, useState } from "react";
import { FileSpreadsheet, Plus, Search, X } from "lucide-react";

import { toast } from "@/components/feedback/toast";
import { BlocklistTable } from "@/components/blocklist/blocklist-table";
import { IncludeNumberDialog } from "@/components/blocklist/include-number-dialog";
import { RemovePanel } from "@/components/blocklist/remove-panel";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import {
  countOptOuts,
  filterRows,
  removalToastTitle,
  selectionState,
  toggleAllVisible,
  toggleId,
  visibleSelection,
} from "@/lib/blocklist-selection";
import type { BlocklistRow, RemoveNumbersResponse } from "@/types/blocklist";

const ImportSheetDialog = dynamic(
  () => import("@/components/blocklist/import-sheet-dialog").then((mod) => ({ default: mod.ImportSheetDialog })),
  { ssr: false },
);

const EXIT_MS = 220;

interface BlocklistManagerProps {
  initialRows: BlocklistRow[];
  emptyTitle: string;
  emptyMessage: string;
}

export function BlocklistManager({ initialRows, emptyTitle, emptyMessage }: BlocklistManagerProps): React.ReactElement {
  const [rows, setRows] = useState<BlocklistRow[]>(initialRows);
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [exiting, setExiting] = useState<ReadonlySet<string>>(new Set());
  const [highlightId, setHighlightId] = useState<string | null>(null);
  const [includeOpen, setIncludeOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [removeTarget, setRemoveTarget] = useState<BlocklistRow | null>(null);
  const [removeError, setRemoveError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const visible = useMemo(() => filterRows(rows, query), [rows, query]);
  const visibleIds = useMemo(() => visible.map((row) => row.id), [visible]);
  const shownSelection = useMemo(() => visibleSelection(selected, visibleIds), [selected, visibleIds]);
  const selectedOptOuts = countOptOuts(rows, shownSelection);

  function addRows(added: BlocklistRow[]): void {
    if (added.length === 0) return;
    setRows((current) => {
      const known = new Set(current.map((row) => row.id));
      return [...added.filter((row) => !known.has(row.id)), ...current];
    });
  }

  async function removeIds(ids: string[], justification: string): Promise<void> {
    setBusy(true);
    setRemoveError(null);
    try {
      const response = await fetch("/api/blocklist/remove", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ids, justification: justification || undefined }),
      });
      const body = (await response.json()) as RemoveNumbersResponse | { error: string };
      if ("code" in body && body.code === "justification_required") {
        setRemoveError(
          body.optOutCount === 1
            ? "Um dos números pediu para não receber avisos. Escreva a justificativa para removê-lo."
            : `${body.optOutCount} dos números pediram para não receber avisos. Escreva a justificativa para removê-los.`,
        );
        return;
      }
      if (!response.ok || !("removedIds" in body)) throw new Error("remove failed");

      const gone = new Set(body.removedIds);
      setRemoveTarget(null);
      setExiting((current) => new Set([...current, ...gone]));
      toast.success(removalToastTitle(body.removed));
      window.setTimeout(() => {
        setRows((current) => current.filter((row) => !gone.has(row.id)));
        setExiting((current) => new Set([...current].filter((id) => !gone.has(id))));
        setSelected((current) => new Set([...current].filter((id) => !gone.has(id))));
      }, EXIT_MS);
    } catch {
      toast.error("Não foi possível remover", { description: "Nada foi alterado. Tente novamente." });
    } finally {
      setBusy(false);
    }
  }

  const count = shownSelection.size;

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="relative w-full sm:max-w-xs">
          <Search aria-hidden className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            type="search"
            inputMode="tel"
            aria-label="Buscar número"
            placeholder="Buscar número"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            className="pl-9"
          />
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" onClick={() => setImportOpen(true)}>
            <FileSpreadsheet />
            Incluir planilha (Excel/CSV)
          </Button>
          <Button onClick={() => setIncludeOpen(true)}>
            <Plus />
            Incluir número
          </Button>
        </div>
      </div>

      <div>
        <BlocklistTable
          rows={visible}
          totalCount={rows.length}
          selected={selected}
          selectionState={selectionState(selected, visibleIds)}
          onToggleRow={(id) => {
            setRemoveError(null);
            setSelected((current) => toggleId(current, id));
          }}
          onToggleAll={() => {
            setRemoveError(null);
            setSelected((current) => toggleAllVisible(current, visibleIds));
          }}
          onRemoveRow={(row) => {
            setRemoveError(null);
            setRemoveTarget(row);
          }}
          highlightId={highlightId}
          onHighlightDone={() => setHighlightId(null)}
          exitingIds={exiting}
          emptyTitle={emptyTitle}
          emptyMessage={emptyMessage}
        />
      </div>

      {count > 0 && (
        <section
          aria-label="Remover números selecionados"
          className="sticky bottom-4 z-30 flex flex-col gap-3 border bg-card p-4 text-card-foreground shadow-lg animate-in fade-in slide-in-from-bottom-2 duration-200 motion-reduce:animate-none"
        >
          <div className="flex items-center justify-between gap-3">
            <p className="text-sm font-medium" aria-live="polite">
              {count === 1 ? "1 selecionado" : `${count} selecionados`}
              {selectedOptOuts > 0 && (
                <span className="font-normal text-muted-foreground">
                  {" "}
                  · {selectedOptOuts === 1 ? "1 pediu" : `${selectedOptOuts} pediram`} para não receber
                </span>
              )}
            </p>
            <Button
              variant="ghost"
              size="xs"
              onClick={() => {
                setRemoveError(null);
                setSelected(new Set());
              }}
            >
              <X />
              Limpar
            </Button>
          </div>
          <RemovePanel
            count={count}
            optOutCount={selectedOptOuts}
            error={removeError}
            busy={busy}
            onConfirm={(justification) => void removeIds([...shownSelection], justification)}
          />
        </section>
      )}

      <IncludeNumberDialog
        open={includeOpen}
        onOpenChange={setIncludeOpen}
        onAdded={(row) => {
          addRows([row]);
          setHighlightId(row.id);
          toast.success("Número incluído na lista");
        }}
      />
      {importOpen && <ImportSheetDialog open={importOpen} onOpenChange={setImportOpen} onImported={addRows} />}

      <Dialog open={removeTarget !== null} onOpenChange={(open) => !open && !busy && setRemoveTarget(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Remover da lista</DialogTitle>
            <DialogDescription>
              {removeTarget?.phone}: este número volta a receber avisos nos próximos Envios.
            </DialogDescription>
          </DialogHeader>
          {removeTarget && (
            <RemovePanel
              key={removeTarget.id}
              count={1}
              optOutCount={removeTarget.optedOut ? 1 : 0}
              error={removeError}
              busy={busy}
              onConfirm={(justification) => void removeIds([removeTarget.id], justification)}
            />
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
