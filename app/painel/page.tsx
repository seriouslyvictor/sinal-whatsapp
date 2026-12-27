"use client";

// Painel: today's numbers, counted from the Mensagens themselves, and the latest
// Envios. Starting a Novo envio lives on Início and in the top bar; every row
// here opens its Envio.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { cn } from "cn";

import { mergeLiveEnvios, useShellLiveState } from "@/components/app-shell/live-state";
import { focusRing } from "@/components/app-shell/nav-parts";
import { EnvioList, EnvioListSkeleton } from "@/components/envio/envio-list";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useVisibilityPoll } from "@/hooks/use-visibility-poll";
import { painelTiles, type PainelTile } from "@/lib/painel-view";
import type { Campaign } from "@/types/campaign";
import type { DashboardStats } from "@/types/dashboard-stats";

const RECENT_LIMIT = 10;
const PAINEL_POLL_MS = 10_000;
const IN_FLIGHT = new Set(["RUNNING", "PENDING", "PAUSED"]);

async function readJson<T>(url: string, signal?: AbortSignal): Promise<T> {
  const response = await fetch(url, { cache: "no-store", signal });
  if (!response.ok) throw new Error(`${url} answered ${response.status}`);
  const body = (await response.json()) as { success?: boolean; data: T };
  if (body.success === false) throw new Error(`${url} failed`);
  return body.data;
}

function Tile({ tile }: { tile: PainelTile }): React.ReactElement {
  return (
    <div className="flex flex-col gap-1 px-4 py-4 sm:px-5">
      <dt className="text-sm text-muted-foreground">{tile.label}</dt>
      <dd className="text-3xl font-bold tabular-nums text-foreground">{tile.value}</dd>
      <dd className="text-xs text-muted-foreground">{tile.detail}</dd>
    </div>
  );
}

// Hairline grid: the 1px gaps show the border colour between the tiles.
const tilesClass =
  "grid gap-px overflow-hidden rounded-lg border border-border bg-border grid-cols-2 lg:grid-cols-4 [&>*]:bg-card";

export default function PainelPage(): React.ReactElement {
  const { state: liveState, campaignVersion, openNewEnvio } = useShellLiveState();
  const [stats, setStats] = useState<DashboardStats | "failed" | null>(null);
  const [envios, setEnvios] = useState<Campaign[] | "failed" | null>(null);
  const statsRequestRef = useRef<AbortController | null>(null);
  const enviosRequestRef = useRef<AbortController | null>(null);

  const cancelAll = useCallback(() => {
    statsRequestRef.current?.abort();
    statsRequestRef.current = null;
    enviosRequestRef.current?.abort();
    enviosRequestRef.current = null;
  }, []);

  // A failed refresh keeps what is already on screen; only a failed first load shows the error.
  const loadStats = useCallback(async (force = false) => {
    if (statsRequestRef.current) {
      if (!force) return;
      statsRequestRef.current.abort();
      statsRequestRef.current = null;
    }
    const controller = new AbortController();
    statsRequestRef.current = controller;
    try {
      const data = await readJson<DashboardStats>("/api/dashboard/stats?period=today", controller.signal);
      if (!controller.signal.aborted) setStats(data);
    } catch {
      if (!controller.signal.aborted) {
        setStats((current) => (current && current !== "failed" ? current : "failed"));
      }
    } finally {
      if (statsRequestRef.current === controller) statsRequestRef.current = null;
    }
  }, []);

  const loadEnvios = useCallback(async (force = false) => {
    if (enviosRequestRef.current) {
      if (!force) return;
      enviosRequestRef.current.abort();
      enviosRequestRef.current = null;
    }
    const controller = new AbortController();
    enviosRequestRef.current = controller;
    try {
      const data = await readJson<Campaign[]>(`/api/campaigns?limit=${RECENT_LIMIT}`, controller.signal);
      if (!controller.signal.aborted) setEnvios(data);
    } catch {
      if (!controller.signal.aborted) {
        setEnvios((current) => (current && current !== "failed" ? current : "failed"));
      }
    } finally {
      if (enviosRequestRef.current === controller) enviosRequestRef.current = null;
    }
  }, []);

  useEffect(() => {
    void loadStats(true);
    void loadEnvios(true);
    return cancelAll;
  }, [loadStats, loadEnvios, cancelAll]);

  useEffect(() => {
    if (campaignVersion === 0) return;
    void loadEnvios(false);
    void loadStats(false);
  }, [campaignVersion, loadEnvios, loadStats]);

  const displayEnvios = useMemo(
    () => (Array.isArray(envios) ? mergeLiveEnvios(envios, liveState?.envios) : envios),
    [envios, liveState?.envios],
  );

  // Refresh only while something is sending; pause while hidden and refresh once on tab focus.
  const sending =
    (liveState?.envios.length ?? 0) > 0 ||
    (Array.isArray(displayEnvios) && displayEnvios.some((envio) => IN_FLIGHT.has(envio.status)));

  useVisibilityPoll(
    async () => {
      await Promise.all([loadEnvios(false), loadStats(false)]);
    },
    sending ? PAINEL_POLL_MS : null,
    {
      skipInitial: true,
      onResume: async () => {
        await Promise.all([loadEnvios(false), loadStats(false)]);
      },
      onCleanup: cancelAll,
    },
  );

  return (
    <div className="space-y-8 p-4 md:p-0">
      <header className="space-y-1">
        <h1 className="text-2xl font-bold text-foreground sm:text-3xl">Painel</h1>
        <p className="text-sm text-muted-foreground sm:text-base">
          Os números de hoje, contados a partir das Mensagens.
        </p>
      </header>

      <section aria-labelledby="hoje" className="space-y-3">
        <h2 id="hoje" className="text-base font-bold">Hoje</h2>
        {stats === "failed" ? (
          <ErrorLine text="Não foi possível carregar os números de hoje." onRetry={() => void loadStats(true)} />
        ) : (
          <dl className={tilesClass}>
            {stats
              ? painelTiles(stats).map((tile) => <Tile key={tile.label} tile={tile} />)
              : Array.from({ length: 4 }, (_, index) => (
                  <div key={index} className="flex flex-col gap-2 px-5 py-4">
                    <Skeleton className="h-4 w-24" />
                    <Skeleton className="h-8 w-16" />
                    <Skeleton className="h-3 w-32" />
                  </div>
                ))}
          </dl>
        )}
      </section>

      <section aria-labelledby="recentes" className="space-y-3">
        <div className="flex items-baseline justify-between gap-3">
          <h2 id="recentes" className="text-base font-bold">Envios recentes</h2>
          <Link
            href="/campaigns"
            className={cn("text-[13px] font-semibold text-primary underline-offset-4 hover:underline", focusRing)}
          >
            Todos os envios
          </Link>
        </div>
        {displayEnvios === null ? (
          <EnvioListSkeleton />
        ) : displayEnvios === "failed" ? (
          <ErrorLine text="Não foi possível carregar os envios." onRetry={() => void loadEnvios(true)} />
        ) : displayEnvios.length === 0 ? (
          <div className="flex flex-col items-center gap-3 rounded-lg border border-dashed border-border px-5 py-10 text-center">
            <p className="text-sm text-muted-foreground">Ainda não há envios. Eles aparecem aqui assim que você começar um.</p>
            <Button onClick={openNewEnvio}>Novo envio</Button>
          </div>
        ) : (
          <EnvioList envios={displayEnvios} />
        )}
      </section>
    </div>
  );
}

function ErrorLine({ text, onRetry }: { text: string; onRetry: () => void }): React.ReactElement {
  return (
    <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-card px-5 py-4">
      <p className="text-sm text-foreground">{text}</p>
      <Button variant="outline" size="sm" onClick={onRetry}>
        Tentar novamente
      </Button>
    </div>
  );
}
