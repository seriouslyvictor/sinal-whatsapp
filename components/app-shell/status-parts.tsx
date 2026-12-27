"use client";

// Live-state pieces of the app shell's status bar.

import Link from "next/link";
import { useState } from "react";
import { Pause, Play } from "lucide-react";
import { cn } from "cn";

import {
  envioProgress,
  type LiveEnvio,
  type LiveState,
  type NumberState,
} from "@/components/app-shell/live-state";
import StatusMark from "@/components/react-bits/status-mark";
import { campaignStatusDisplay, numberStateDisplay } from "@/lib/status-display";
import {
  NUMBER_LABEL,
  focusRing,
  transition,
} from "@/components/app-shell/nav-parts";

const ENVIO_LABEL: Record<LiveEnvio["status"], string> = {
  RUNNING: "Enviando",
  PAUSED: "Pausado",
  PENDING: "Na fila",
};

/** Under 10% of the day's Limite de envio left counts as needing attention. */
export function budgetLow(state: LiveState): boolean {
  return state.perDay > 0 && state.remainingToday / state.perDay < 0.1;
}

function MiniBar({ percent, tone = "accent" }: { percent: number; tone?: "accent" | "warn" | "muted" }) {
  return (
    <span className="relative block h-1.5 w-16 overflow-hidden rounded-full bg-muted">
      <span
        className={cn(
          "absolute inset-y-0 left-0 rounded-full transition-[width] duration-500 ease-out",
          tone === "accent" && "bg-primary",
          tone === "warn" && "bg-amber-500",
          tone === "muted" && "bg-muted-foreground/60",
        )}
        style={{ width: `${percent}%` }}
      />
    </span>
  );
}

const chip =
  "inline-flex h-8 shrink-0 items-center gap-2 rounded-md px-2.5 text-[13px]";

export function NumberChip({ number, bare = false }: { number: NumberState; bare?: boolean }) {
  const alert = number === "disconnected" || number === "unknown";
  return (
    <Link
      href="/sender-number"
      className={cn(
        chip,
        bare ? "px-0" : alert ? "bg-destructive/10 text-destructive-ink hover:bg-destructive/15" : "hover:bg-accent",
        transition,
        focusRing,
      )}
    >
      <span aria-hidden="true" className="inline-flex shrink-0">
        <StatusMark status={numberStateDisplay(number).status} size={14} />
      </span>
      <span className={cn(!alert && "text-muted-foreground")}>Número de envio</span>
      <span className="font-medium">{NUMBER_LABEL[number]}</span>
    </Link>
  );
}

export function EnvioChip({
  envio,
  onControl,
}: {
  envio: LiveEnvio;
  onControl: (id: string, action: "pause" | "resume") => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const { done, total, percent } = envioProgress(envio);
  const running = envio.status === "RUNNING";
  const canControl = envio.status !== "PENDING";

  async function toggle() {
    setBusy(true);
    try {
      await onControl(envio.id, running ? "pause" : "resume");
    } finally {
      setBusy(false);
    }
  }

  return (
    <span className="inline-flex min-w-0 items-center gap-1 rounded-md bg-accent/60 py-0.5 pl-1 pr-0.5">
      <Link
        href={`/campaigns/${envio.id}`}
        aria-label={`${ENVIO_LABEL[envio.status]}: ${envio.name}, ${done} de ${total}`}
        className={cn(chip, "h-7 min-w-0 shrink px-1.5 hover:text-foreground", transition, focusRing)}
      >
        <span aria-hidden="true" className="inline-flex shrink-0">
          <StatusMark status={campaignStatusDisplay(envio.status).status} size={14} />
        </span>
        <span className="hidden shrink-0 text-muted-foreground @2xs/now:inline">{ENVIO_LABEL[envio.status]}</span>
        <span className="hidden min-w-0 truncate font-medium @xs/now:inline">{envio.name}</span>
        <span className="hidden shrink-0 @md/now:block">
          <MiniBar percent={percent} tone={running ? "accent" : "muted"} />
        </span>
        <span className="hidden shrink-0 tabular-nums text-muted-foreground @min-[10rem]/now:inline">
          {done}/{total}
        </span>
      </Link>
      {canControl && (
        <button
          type="button"
          onClick={() => void toggle()}
          disabled={busy}
          aria-label={running ? `Pausar ${envio.name}` : `Continuar ${envio.name}`}
          className={cn(
            "inline-flex h-7 shrink-0 cursor-pointer items-center gap-1.5 rounded-sm bg-background px-2 text-xs font-medium hover:bg-background/70 active:scale-[0.97] disabled:opacity-50",
            "transition-[background-color,transform,opacity] duration-150 ease-out",
            focusRing,
          )}
        >
          {running ? <Pause aria-hidden="true" className="h-3 w-3" /> : <Play aria-hidden="true" className="h-3 w-3" />}
          {running ? "Pausar" : "Continuar"}
        </button>
      )}
    </span>
  );
}

export function BudgetMeter({ state }: { state: LiveState }) {
  const low = budgetLow(state);
  const used = state.perDay - state.remainingToday;
  const percent = state.perDay === 0 ? 100 : Math.round((used / state.perDay) * 100);
  return (
    <span
      className={cn(chip, "px-1", low && "text-amber-700 dark:text-amber-400")}
      title={`${state.sentToday} enviadas hoje; ${state.remainingToday} de ${state.perDay} ainda disponíveis`}
    >
      <span className={cn(!low && "text-muted-foreground")}>Limite de hoje</span>
      <MiniBar percent={percent} tone={low ? "warn" : "muted"} />
      <span className="tabular-nums font-medium">
        restam {state.remainingToday}
      </span>
    </span>
  );
}
