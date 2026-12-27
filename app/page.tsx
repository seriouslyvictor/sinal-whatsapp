"use client";

// Início: where the Operator starts the work. When the Assistente is configured
// (docs/architecture.md), it leads the left lane alongside a compact right dock holding the
// manual paths (Novo envio, Novo modelo) and a tabbed activity/setup panel.
// Status (Número de envio, daily quota) lives in the AppShell header; numbers
// live in the Painel.

import { useEffect, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { ArrowRight, Check, FilePlus, Send, Sparkles } from "lucide-react";
import { cn } from "cn";

import { useShellLiveState } from "@/components/app-shell/live-state";
import { focusRing, transition } from "@/components/app-shell/nav-parts";
import { AssistenteSection } from "@/components/assistente/assistente-section";
import StatusMark from "@/components/react-bits/status-mark";
import { panel } from "@/components/templates/frame";
import { Progress } from "@/components/ui/progress";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { firstSteps, greetingFor, resumeItems, type DraftEnvio } from "@/lib/home-view";
import { campaignStatusDisplay } from "@/lib/status-display";

type Counts = { templates: number; envios: number; drafts: DraftEnvio[] };

async function readJson(url: string) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url} answered ${response.status}`);
  return response.json();
}

async function readCounts(): Promise<Counts> {
  const [templates, all, drafts] = await Promise.all([
    readJson("/api/templates"),
    readJson("/api/campaigns?limit=1"),
    readJson("/api/campaigns?status=DRAFT&limit=3"),
  ]);
  return {
    templates: templates.templates.length,
    // A saved draft is not an Envio made yet.
    envios: all.pagination.total - drafts.pagination.total,
    drafts: drafts.data,
  };
}

const noSubscribe = () => () => {};

export default function HomePage(): React.ReactElement {
  const { state, number, openNewEnvio } = useShellLiveState();
  const [counts, setCounts] = useState<Counts | "failed" | null>(null);
  const [assistenteAvailable, setAssistenteAvailable] = useState(false);
  const [dockTab, setDockTab] = useState<"continuar" | "passos">("continuar");
  // The Operator's clock, not the server's; nothing on the server render.
  const greeting = useSyncExternalStore(noSubscribe, () => greetingFor(new Date().getHours()), () => null);

  useEffect(() => {
    // Unknown counts hide Primeiros passos rather than show done steps as undone.
    readCounts().then(setCounts).catch(() => setCounts("failed"));
  }, []);

  const loaded = counts !== null && counts !== "failed" ? counts : null;
  const items = state && counts ? resumeItems(state.envios, loaded?.drafts ?? []) : null;
  const steps = loaded
    ? firstSteps({ numberConnected: number === "connected", templateCount: loaded.templates, envioCount: loaded.envios })
    : null;
  const showSetupTab = Boolean(steps && !steps.finished);
  const activeTab = !showSetupTab && dockTab === "passos" ? "continuar" : dockTab;

  return (
    <div className={cn("mx-auto flex w-full flex-col gap-5", assistenteAvailable ? "max-w-[1440px]" : "max-w-3xl")}>
      <header className="flex flex-wrap items-baseline justify-between gap-3">
        <h1 className="text-xl font-bold tracking-tight text-foreground sm:text-2xl">
          {greeting ? `${greeting}. ` : ""}O que vamos enviar hoje?
        </h1>
        <Link
          href="/painel"
          className={cn(
            "inline-flex items-center gap-1 text-xs font-semibold text-muted-foreground transition-colors hover:text-foreground",
            focusRing,
          )}
        >
          Painel <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
        </Link>
      </header>

      <div className={cn("grid grid-cols-1 items-start gap-6", assistenteAvailable && "xl:grid-cols-12")}>
        {/* Left lane: the Assistente when configured for this installation (docs/architecture.md). */}
        <section className={cn("flex flex-col gap-2.5", assistenteAvailable ? "xl:col-span-7" : "hidden")}>
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-primary">
              <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
              Modo assistido · Mais rápido
            </span>
            <span className="text-xs text-muted-foreground">Prepara o Envio, nunca envia sozinho</span>
          </div>
          <AssistenteSection
            className="h-[calc(100dvh-13rem)] min-h-[540px] xl:h-[calc(100dvh-12.75rem)] xl:min-h-[560px]"
            onAvailabilityChange={setAssistenteAvailable}
          />
        </section>

        {/* Right dock: borderless manual shortcuts + clean activity/setup frame. */}
        <aside
          aria-label="Atalhos e andamento"
          className={cn("flex flex-col gap-5", assistenteAvailable && "xl:col-span-5")}
        >
          <section aria-labelledby="caminho-manual" className="flex flex-col gap-2">
            <h2 id="caminho-manual" className="text-xs font-medium text-muted-foreground">
              {assistenteAvailable ? "Prefere montar manualmente?" : "Começar"}
            </h2>
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              <button
                type="button"
                onClick={openNewEnvio}
                className={cn(
                  "flex cursor-pointer items-center gap-3 rounded-none bg-primary px-3.5 py-3 text-left text-primary-foreground hover:bg-primary/92 active:scale-[0.99]",
                  transition,
                  focusRing,
                )}
              >
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-none bg-primary-foreground text-primary">
                  <Send className="h-3.5 w-3.5" aria-hidden="true" />
                </span>
                <span className="min-w-0">
                  <span className="block text-sm font-semibold">Novo envio</span>
                  <span className="block truncate text-xs text-primary-foreground/85">Modelo + planilha</span>
                </span>
              </button>

              <Link
                href="/templates?novo=1"
                className={cn(
                  "flex items-center gap-3 rounded-none bg-muted/70 px-3.5 py-3 text-foreground hover:bg-muted active:scale-[0.99]",
                  transition,
                  focusRing,
                )}
              >
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-none bg-background/80">
                  <FilePlus className="h-3.5 w-3.5" aria-hidden="true" />
                </span>
                <span className="min-w-0">
                  <span className="block text-sm font-semibold">Novo modelo</span>
                  <span className="block truncate text-xs text-muted-foreground">Texto com campos</span>
                </span>
              </Link>
            </div>
          </section>

          <section aria-label="Atividade e primeiros passos">
            <Tabs
              value={activeTab}
              onValueChange={(value) => setDockTab(value === "passos" ? "passos" : "continuar")}
              className="gap-2"
            >
              <div className="flex items-center justify-between gap-2 px-0.5">
                <TabsList variant="line" className="h-auto gap-3 p-0">
                  <TabsTrigger
                    value="continuar"
                    className="h-auto cursor-pointer border-0 px-0 py-0.5 text-xs font-semibold tracking-normal normal-case text-muted-foreground shadow-none after:hidden data-active:text-foreground"
                  >
                    Em andamento{items ? ` (${items.length})` : ""}
                  </TabsTrigger>
                  {showSetupTab && steps && (
                    <TabsTrigger
                      value="passos"
                      className="h-auto cursor-pointer border-0 px-0 py-0.5 text-xs font-semibold tracking-normal normal-case text-muted-foreground shadow-none after:hidden data-active:text-foreground"
                    >
                      Primeiros passos ({steps.done}/{steps.total})
                    </TabsTrigger>
                  )}
                </TabsList>
                {activeTab === "continuar" && (
                  <Link href="/campaigns" className={cn("text-xs font-medium text-muted-foreground hover:text-foreground", focusRing)}>
                    Ver todos
                  </Link>
                )}
              </div>

              <div>
                <div className={cn(panel, "p-3")}>
                  <TabsContent value="continuar" className="mt-0">
                    {!items ? (
                      <div className="flex flex-col gap-3 p-1">
                        <Skeleton className="h-10 w-full rounded-none" />
                        <Skeleton className="h-10 w-full rounded-none" />
                      </div>
                    ) : items.length === 0 ? (
                      <p className="px-2 py-8 text-center text-xs text-muted-foreground">
                        Nada em andamento. Os envios que você começar aparecem aqui.
                      </p>
                    ) : (
                      <ol className="flex flex-col gap-1">
                        {items.map((item) => {
                          const display = campaignStatusDisplay(item.status);
                          return (
                            <li key={item.id}>
                              <Link
                                href={item.href}
                                className={cn(
                                  "group flex items-start gap-3 rounded-none px-2.5 py-2.5 transition-colors hover:bg-accent/60",
                                  focusRing,
                                )}
                              >
                                <span className="mt-1 shrink-0">
                                  <StatusMark status={display.status} label="" size={10} fontSize={10} />
                                </span>
                                <span className="flex min-w-0 flex-1 flex-col gap-1">
                                  <span className="flex items-baseline justify-between gap-2">
                                    <span className="truncate text-[13px] font-medium text-foreground group-hover:text-primary">
                                      {item.name}
                                    </span>
                                    <span className="shrink-0 text-[11px] text-muted-foreground">{display.label}</span>
                                  </span>
                                  <span className="text-xs text-muted-foreground">{item.detail}</span>
                                  {item.percent !== null && item.status === "RUNNING" && (
                                    <Progress value={item.percent} aria-label={`${item.percent}% enviado`} className="mt-0.5 h-1" />
                                  )}
                                </span>
                              </Link>
                            </li>
                          );
                        })}
                      </ol>
                    )}
                  </TabsContent>

                  {showSetupTab && steps && (
                    <TabsContent value="passos" className="mt-0">
                      <ol className="flex flex-col px-1.5 py-1">
                        {steps.steps.map((step, index) => {
                          const isLast = index === steps.steps.length - 1;
                          return (
                            <li key={step.id} className={cn("relative flex items-start gap-3", !isLast && "pb-4")}>
                              {!isLast && (
                                <span
                                  aria-hidden="true"
                                  className="absolute left-[7px] top-5 bottom-0 w-px bg-border"
                                />
                              )}
                              <span className="relative z-10 mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center">
                                {step.done ? (
                                  <Check aria-hidden="true" className="h-3.5 w-3.5 text-muted-foreground" strokeWidth={2.2} />
                                ) : (
                                  <span aria-hidden="true" className="h-2 w-2 rounded-full bg-primary" />
                                )}
                              </span>
                              {step.done ? (
                                <div className="flex min-w-0 flex-1 items-baseline justify-between gap-2">
                                  <span className="text-[13px] font-medium text-muted-foreground line-through">
                                    {step.label}
                                    <span className="sr-only"> (feito)</span>
                                  </span>
                                  <span className="shrink-0 text-[11px] text-muted-foreground">Feito</span>
                                </div>
                              ) : step.href ? (
                                <Link
                                  href={step.href}
                                  className={cn(
                                    "group flex min-w-0 flex-1 items-baseline justify-between gap-2 text-[13px] font-medium text-foreground hover:text-primary",
                                    focusRing,
                                  )}
                                >
                                  <span>{step.label}</span>
                                  <span className="shrink-0 text-[11px] font-medium text-primary group-hover:underline">
                                    Fazer →
                                  </span>
                                </Link>
                              ) : (
                                <button
                                  type="button"
                                  onClick={openNewEnvio}
                                  className={cn(
                                    "group flex min-w-0 flex-1 cursor-pointer items-baseline justify-between gap-2 text-left text-[13px] font-medium text-foreground hover:text-primary",
                                    focusRing,
                                  )}
                                >
                                  <span>{step.label}</span>
                                  <span className="shrink-0 text-[11px] font-medium text-primary group-hover:underline">
                                    Fazer →
                                  </span>
                                </button>
                              )}
                            </li>
                          );
                        })}
                      </ol>
                    </TabsContent>
                  )}
                </div>
              </div>
            </Tabs>
          </section>
        </aside>
      </div>
    </div>
  );
}
