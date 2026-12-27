"use client";

// <EnvioList envios={campaigns} /> renders one row per Envio, under "Precisa de você" and "Histórico": name, status,
// Modelo, a hint when the Operator has something to do, date and "28 de 32 entregues" with a bar. The whole row links to the Envio's own screen.

import Link from "next/link";
import { format } from "date-fns";
import { ptBR } from "date-fns/locale";
import { ChevronRight } from "lucide-react";

import StatusMark from "@/components/react-bits/status-mark";
import { Progress } from "@/components/ui/progress";
import { Skeleton } from "@/components/ui/skeleton";
import { envioActionHint, envioListDelivery, groupEnvios } from "@/lib/envio-list-view";
import { TONE_INDICATOR_CLASS } from "@/lib/envio-tracking-view";
import { campaignStatusDisplay } from "@/lib/status-display";
import { templateTitle } from "@/lib/template-view";
import type { Campaign } from "@/types/campaign";

const listClass = "@container divide-y divide-border overflow-hidden rounded-lg border border-border bg-card";

// Name + Modelo | status | delivery | date | chevron on desktop; stacked on a phone.
const rowGrid =
  "grid grid-cols-[1fr_auto] items-center gap-x-4 gap-y-2 px-4 py-3.5 @3xl:grid-cols-[minmax(0,1.6fr)_9rem_minmax(10rem,1fr)_8.5rem_1rem] @3xl:gap-x-6";

function formatCreated(date: string): string {
  return format(new Date(date), "d MMM yyyy, HH:mm", { locale: ptBR });
}

export function EnvioList({ envios }: { envios: Campaign[] }): React.ReactElement {
  const groups = groupEnvios(envios);
  return (
    <div className="space-y-6">
      {groups.map((group) => {
        const headingId = `envio-group-${group.key}`;
        return (
          <section key={group.key} aria-labelledby={headingId} className="space-y-2">
            <h2 id={headingId} className="text-sm font-semibold text-foreground">
              {group.title}
            </h2>
            <ul className={listClass}>
              {group.envios.map((envio) => (
                <li key={envio.id}>
                  <EnvioRow envio={envio} />
                </li>
              ))}
            </ul>
          </section>
        );
      })}
    </div>
  );
}

function EnvioRow({ envio }: { envio: Campaign }): React.ReactElement {
  const status = campaignStatusDisplay(envio.status);
  const delivery = envioListDelivery(envio);
  const modelo = envio.template ? templateTitle(envio.template.name) : null;
  const hint = envioActionHint(envio.status);

  return (
    <Link
      href={`/campaigns/${envio.id}`}
      className={`${rowGrid} group outline-none focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-solid focus-visible:outline-primary min-h-11 transition-colors duration-150 ease-out hover:bg-muted/60 focus-visible:bg-muted/60`}
    >
      <div className="min-w-0">
        <p className="truncate font-medium text-foreground" title={envio.name}>
          {envio.name}
        </p>
        {modelo && (
          <p className="truncate text-sm text-muted-foreground" title={modelo}>
            {modelo}
          </p>
        )}
        {hint && <p className="mt-0.5 truncate text-sm font-medium text-foreground" title={hint}>{hint}</p>}
      </div>

      <div className="justify-self-end @3xl:justify-self-start">
        <StatusMark {...status} size={16} fontSize={13} />
      </div>

      <div className="col-span-2 min-w-0 @3xl:col-span-1">
        <p className={`text-sm tabular-nums ${delivery.kind === "delivery" ? (delivery.tone === "partial" ? "text-warning-ink" : "text-foreground") : "text-muted-foreground"}`}>
          {delivery.text}
        </p>
        {delivery.kind === "delivery" && (
          <Progress value={delivery.percent} aria-label={`${delivery.percent}% das mensagens entregues`} className="mt-1.5 h-1 rounded-full" indicatorClassName={TONE_INDICATOR_CLASS[delivery.tone]} />
        )}
      </div>

      <p className="col-span-2 text-xs text-muted-foreground tabular-nums @3xl:col-span-1 @3xl:text-right @3xl:text-sm">
        <span className="@3xl:sr-only">Criado em </span>
        <time dateTime={envio.createdAt}>{formatCreated(envio.createdAt)}</time>
      </p>

      <ChevronRight
        aria-hidden="true"
        className="hidden h-4 w-4 text-muted-foreground transition-transform duration-150 ease-out group-hover:translate-x-0.5 @3xl:block"
      />
    </Link>
  );
}

// Same row shape as the loaded list, so nothing jumps when data arrives.
export function EnvioListSkeleton(): React.ReactElement {
  return (
    <ul role="status" aria-label="Carregando envios" className={listClass}>
      {Array.from({ length: 5 }, (_, row) => (
        <li key={row} className={rowGrid}>
          <div className="space-y-1.5">
            <Skeleton className="h-4 w-48 max-w-full" />
            <Skeleton className="h-3.5 w-28" />
          </div>
          <Skeleton className="h-4 w-24 justify-self-end @3xl:justify-self-start" />
          <div className="col-span-2 space-y-2 @3xl:col-span-1">
            <Skeleton className="h-3.5 w-32" />
            <Skeleton className="h-1 w-full" />
          </div>
          <Skeleton className="col-span-2 h-3.5 w-32 @3xl:col-span-1 @3xl:ml-auto" />
          <span className="hidden @3xl:block" />
        </li>
      ))}
    </ul>
  );
}
