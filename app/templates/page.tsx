"use client";

import { Suspense, useCallback, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Plus } from "lucide-react";
import { cn } from "cn";

import { toast } from "@/components/feedback/toast";

import { TooltipProvider } from "@/components/ui/tooltip";
import { TEMPLATES_CHANGED } from "@/components/app-shell/context-panel";
import { NewTemplateDialog } from "@/components/modals/new-template-dialog";
import { focusRing, primaryButton } from "@/components/templates/frame";
import { TemplateCard } from "@/components/templates/template-card";
import { TemplateGridSkeleton } from "@/components/templates/template-skeleton";
import { TemplateEmptyState } from "@/components/templates/template-empty-state";
import { TemplateErrorState } from "@/components/templates/template-error-state";
import { groupByTopic } from "@/lib/template-topics";
import { excludedMessage } from "@/lib/template-view";
import type { TemplateSummary } from "@/types/template";

/**
 * Reads `?modelo=<id>` (set by the Modelos panel) and scrolls that card into view,
 * and `?novo=1` (set by Início) to open the Novo modelo dialog.
 */
function PickedModelo({ onPick, onNew }: { onPick: (id: string | null) => void; onNew: () => void }): null {
  const params = useSearchParams();
  const router = useRouter();
  const picked = params.get("modelo");
  const wantsNew = params.get("novo") === "1";
  useEffect(() => {
    onPick(picked);
    if (picked) document.getElementById(`modelo-${picked}`)?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, [picked, onPick]);
  useEffect(() => {
    if (!wantsNew) return;
    onNew();
    // Drop `novo` (and only it) so a reload doesn't open the dialog again.
    const rest = new URLSearchParams(params);
    rest.delete("novo");
    router.replace(rest.size > 0 ? `/templates?${rest}` : "/templates", { scroll: false });
  }, [wantsNew, onNew, params, router]);
  return null;
}

export default function TemplatesPage(): React.ReactElement {
  const [templates, setTemplates] = useState<TemplateSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [picked, setPicked] = useState<string | null>(null);
  const [editing, setEditing] = useState<TemplateSummary | null>(null);
  // Opened from Início: always a new Modelo, never the one last edited.
  const openNewDialog = useCallback(() => {
    setEditing(null);
    setDialogOpen(true);
  }, []);

  const load = useCallback(async function load(): Promise<void> {
    try {
      setLoading(true);
      setError(null);
      const response = await fetch("/api/templates");
      if (!response.ok) throw new Error("request failed");
      const data = (await response.json()) as { templates: TemplateSummary[] };
      setTemplates(data.templates);
    } catch {
      setError("Não foi possível carregar os modelos. Tente novamente em instantes.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  function openNew(): void {
    setEditing(null);
    setDialogOpen(true);
  }

  function openEdit(template: TemplateSummary): void {
    setEditing(template);
    setDialogOpen(true);
  }

  function handleDialogOpenChange(open: boolean): void {
    setDialogOpen(open);
    if (!open) setEditing(null);
  }

  async function handleExclude(template: TemplateSummary): Promise<void> {
    try {
      const response = await fetch(`/api/templates/${encodeURIComponent(template.id)}`, { method: "DELETE" });
      const data = await response.json().catch(() => ({}));
      // 404: already gone, so it leaves the list all the same.
      if (!response.ok && response.status !== 404) throw new Error("request failed");
      toast.success(excludedMessage(data.outcome === "archived" ? "archived" : "deleted"));
      setTemplates((prev) => prev.filter((t) => t.id !== template.id));
      window.dispatchEvent(new Event(TEMPLATES_CHANGED));
    } catch {
      toast.error("Não foi possível excluir o modelo. Tente novamente.");
    }
  }

  function handleSaved(template: TemplateSummary): void {
    window.dispatchEvent(new Event(TEMPLATES_CHANGED));
    setTemplates((prev) =>
      [...prev.filter((t) => t.id !== template.id), template].sort((a, b) =>
        a.name.localeCompare(b.name)
      )
    );
  }

  return (
    <TooltipProvider>
      <div className="space-y-6 p-4 md:p-0">
        <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-start">
          <div>
            <h1 className="text-2xl font-bold text-foreground sm:text-3xl">
              Modelos de mensagem
            </h1>
            <p className="mt-1 text-sm text-muted-foreground sm:text-base">
              Escolha um modelo pronto ou crie um novo para os seus avisos.
            </p>
          </div>
          <button
            type="button"
            onClick={openNew}
            className={cn(primaryButton, focusRing, "w-full sm:w-auto")}
          >
            <Plus className="h-3.5 w-3.5" aria-hidden />
            Novo modelo
          </button>
        </div>

        {loading ? (
          <TemplateGridSkeleton />
        ) : error ? (
          <TemplateErrorState message={error} onRetry={load} />
        ) : templates.length === 0 ? (
          <TemplateEmptyState onCreate={openNew} />
        ) : (
          <div className="space-y-8">
            {groupByTopic(templates).map((group) => (
              <section key={group.topic} aria-labelledby={`assunto-${group.topic}`} className="space-y-3">
                <h2
                  id={`assunto-${group.topic}`}
                  className="text-xs font-medium uppercase tracking-wider text-muted-foreground"
                >
                  {group.label}
                  <span className="ml-2 tabular-nums">{group.items.length}</span>
                </h2>
                <ul className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                  {group.items.map((template) => (
                    <TemplateCard
                      key={template.id}
                      template={template}
                      highlighted={template.id === picked}
                      onEdit={openEdit}
                      onExclude={handleExclude}
                    />
                  ))}
                </ul>
              </section>
            ))}
          </div>
        )}

        {!loading && (
          <Suspense fallback={null}>
            <PickedModelo onPick={setPicked} onNew={openNewDialog} />
          </Suspense>
        )}

        <NewTemplateDialog
          open={dialogOpen}
          onOpenChange={handleDialogOpenChange}
          editing={editing}
          onSaved={handleSaved}
        />
      </div>
    </TooltipProvider>
  );
}
