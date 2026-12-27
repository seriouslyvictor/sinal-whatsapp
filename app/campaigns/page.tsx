"use client";

import { useState, useEffect, useCallback, useMemo, useRef } from "react";
import { Plus, RefreshCw, Send, X } from "lucide-react";

import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state-beautiful-accessible-no-data-states";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { UpdatedAgo } from "@/components/feedback/updated-ago";
import { mergeLiveEnvios, useShellLiveState } from "@/components/app-shell/live-state";
import { EnvioList, EnvioListSkeleton } from "@/components/envio/envio-list";
import { useVisibilityPoll } from "@/hooks/use-visibility-poll";
import { ALL_STATUSES, envioStatusFilterOptions, envioStatusLabel } from "@/lib/envio-list-view";
import { Campaign, CampaignListResponse } from "@/types/campaign";

const STATUS_OPTIONS = envioStatusFilterOptions();
const LOAD_ERROR = "Não foi possível carregar os envios.";
const ACTIVE_LIST_POLL_MS = 10_000;
const IN_FLIGHT_STATUSES = new Set(["RUNNING", "PENDING", "PAUSED"]);

export default function CampaignsListPage(): React.ReactElement {
  const { state: liveState, campaignVersion, openNewEnvio } = useShellLiveState();
  const [campaigns, setCampaigns] = useState<Campaign[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);
  const [statusFilter, setStatusFilter] = useState<string>(ALL_STATUSES);
  const [page, setPage] = useState(1);
  const [pagination, setPagination] = useState({
    page: 1,
    limit: 20,
    total: 0,
    totalPages: 0,
  });
  const requestRef = useRef<AbortController | null>(null);

  const cancelRequest = useCallback(() => {
    requestRef.current?.abort();
    requestRef.current = null;
  }, []);

  const fetchCampaigns = useCallback(async function fetchCampaigns(quiet = false): Promise<void> {
    if (requestRef.current) {
      if (quiet) return;
      requestRef.current.abort();
      requestRef.current = null;
    }
    const controller = new AbortController();
    requestRef.current = controller;
    try {
      if (!quiet) setLoading(true);

      const params = new URLSearchParams({ page: page.toString(), limit: "20" });
      if (statusFilter !== ALL_STATUSES) params.append("status", statusFilter);

      const response = await fetch(`/api/campaigns?${params.toString()}`, {
        cache: "no-store",
        signal: controller.signal,
      });
      const data: CampaignListResponse = await response.json();
      if (controller.signal.aborted) return;
      if (!data.success) throw new Error(data.error || LOAD_ERROR);

      setCampaigns(data.data);
      setPagination(data.pagination);
      setLastUpdated(new Date());
      setError(false);
    } catch (err) {
      if (controller.signal.aborted) return;
      // A quiet poll that fails keeps the list on screen; the next poll tries again.
      if (!quiet) setError(true);
      console.error("Error fetching campaigns:", err);
    } finally {
      if (requestRef.current === controller) requestRef.current = null;
      if (!controller.signal.aborted) setLoading(false);
    }
  }, [page, statusFilter]);

  useEffect(() => {
    void fetchCampaigns(false);
    return cancelRequest;
  }, [fetchCampaigns, cancelRequest]);

  // Refresh quietly when another part of the shell mutates or finishes a campaign.
  useEffect(() => {
    if (campaignVersion === 0) return;
    void fetchCampaigns(true);
  }, [campaignVersion, fetchCampaigns]);

  const displayCampaigns = useMemo(
    () => mergeLiveEnvios(campaigns, liveState?.envios),
    [campaigns, liveState?.envios],
  );

  const hasActive =
    (liveState?.envios.length ?? 0) > 0 ||
    displayCampaigns.some((campaign) => IN_FLIGHT_STATUSES.has(campaign.status));

  // Poll on a visibility-aware chained timer only while campaigns are active;
  // always refresh once when returning to the tab.
  useVisibilityPoll(() => fetchCampaigns(true), hasActive ? ACTIVE_LIST_POLL_MS : null, {
    skipInitial: true,
    onResume: () => fetchCampaigns(true),
    onCleanup: cancelRequest,
  });

  function handleStatusChange(value: string): void {
    setStatusFilter(value);
    setPage(1);
  }

  function handleClearFilter(): void {
    handleStatusChange(ALL_STATUSES);
  }

  const filterLabel = envioStatusLabel(statusFilter);

  return (
    <div className="space-y-6 p-4 md:p-0">
      <header className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold text-foreground sm:text-3xl">Envios</h1>
          <p className="mt-1 text-sm text-muted-foreground sm:text-base">
            Veja o que aconteceu com cada aviso enviado.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3 sm:flex-col sm:items-end sm:gap-1">
          <div className="flex items-center gap-3">
            <Button onClick={() => void fetchCampaigns()} variant="outline" size="sm" className="h-11 sm:h-9">
              <RefreshCw aria-hidden="true" className="h-4 w-4" />
              Atualizar
            </Button>
            {displayCampaigns.length > 0 && (
              <Button onClick={openNewEnvio} size="sm" className="h-11 sm:h-9">
                <Plus aria-hidden="true" className="h-4 w-4" />
                Novo envio
              </Button>
            )}
          </div>
          <UpdatedAgo at={lastUpdated} />
        </div>
      </header>

      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <Select value={statusFilter} onValueChange={handleStatusChange}>
          <SelectTrigger aria-label="Filtrar por status" className="min-w-44 data-[size=default]:h-11 md:data-[size=default]:h-10">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {STATUS_OPTIONS.map((option) => (
              <SelectItem key={option.value} value={option.value}>
                {option.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {filterLabel && displayCampaigns.length > 0 && (
          <Button variant="ghost" size="sm" onClick={handleClearFilter} className="h-11 md:h-9">
            Limpar filtro
          </Button>
        )}
        {!loading && !error && (
          <p className="ml-auto text-sm text-muted-foreground tabular-nums" aria-live="polite">
            {pagination.total} {pagination.total === 1 ? "envio" : "envios"}
          </p>
        )}
      </div>

      {loading ? (
        <EnvioListSkeleton />
      ) : error ? (
        <div role="alert" className="rounded-lg border border-border bg-card px-4 py-12 text-center">
          <p className="text-foreground">{LOAD_ERROR}</p>
          <Button variant="outline" onClick={() => void fetchCampaigns()} className="mt-4 h-11 md:h-10">
            Tentar novamente
          </Button>
        </div>
      ) : displayCampaigns.length === 0 ? (
        filterLabel ? (
          <EmptyState
            title="Nenhum envio encontrado"
            message={`Nenhum envio está com o status ${filterLabel}.`}
            mainIcon={Send}
            actionLabel="Limpar filtro"
            actionIcon={X}
            onActionClick={handleClearFilter}
          />
        ) : (
          <EmptyState
            title="Nenhum envio encontrado"
            message="Escolha um modelo e envie a planilha para mandar o primeiro aviso."
            mainIcon={Send}
            actionLabel="Novo envio"
            actionIcon={Plus}
            onActionClick={openNewEnvio}
          />
        )
      ) : (
        <>
          <EnvioList envios={displayCampaigns} />
          {pagination.totalPages > 1 && (
            <nav aria-label="Páginas" className="flex items-center justify-between gap-2">
              <Button
                variant="outline"
                size="sm"
                onClick={() => setPage(Math.max(1, page - 1))}
                disabled={page === 1}
                className="h-11 md:h-9"
              >
                Anterior
              </Button>
              <span className="text-sm text-muted-foreground tabular-nums">
                Página {pagination.page} de {pagination.totalPages}
              </span>
              <Button
                variant="outline"
                size="sm"
                onClick={() => setPage(Math.min(pagination.totalPages, page + 1))}
                disabled={page === pagination.totalPages}
                className="h-11 md:h-9"
              >
                Próxima
              </Button>
            </nav>
          )}
        </>
      )}
    </div>
  );
}
