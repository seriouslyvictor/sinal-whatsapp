"use client";

// The signed-in frame. The navigation on the left is for going places, the panel
// beside it holds the section's latest work (Envios, Modelos), and the top bar
// only shows what is live: Envios in flight, the Número de envio, today's
// Limite de envio. Ctrl/⌘K reaches everything from the keyboard.

import dynamic from "next/dynamic";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { usePathname, useRouter } from "next/navigation";
import { signOut } from "next-auth/react";
import { useTheme } from "next-themes";
import { ChevronsRight, CircleUser, LogOut, Moon, Pause, Play, Plus, Search, Send, Sun } from "lucide-react";
import { cn } from "cn";

import { SinalIcon } from "@/components/icons/sinal-icon";
import { CommandPalette, type PaletteCommand } from "@/components/app-shell/command-palette";
import { ContextPanel, panelSectionFor } from "@/components/app-shell/context-panel";
import { toast } from "@/components/feedback/toast";
import { justConnected } from "@/components/app-shell/number-transition";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { LiveStateContext, envioProgress, useLiveState } from "@/components/app-shell/live-state";
import { BottomNav, NAV, NUMBER_ITEM, SideNav } from "@/components/app-shell/nav-parts";
import { BudgetMeter, EnvioChip, NumberChip } from "@/components/app-shell/status-parts";
import { DemoNotice } from "@/components/demo/demo-notice";
import { IS_DEMO } from "@/lib/demo/config";
import type { EnvioHandoff } from "@/types/envio";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

const CampaignWizard = dynamic(
  () => import("@/components/modals/campaign-wizard").then((mod) => ({ default: mod.CampaignWizard })),
  { ssr: false },
);

// Whether the Operator collapsed the panel, remembered per browser.
const PANEL_KEY = "sinal-painel-recolhido";
const panelListeners = new Set<() => void>();

function readPanelCollapsed(): boolean {
  try {
    return localStorage.getItem(PANEL_KEY) === "1";
  } catch {
    return false;
  }
}

function setPanelCollapsed(collapsed: boolean): void {
  try {
    localStorage.setItem(PANEL_KEY, collapsed ? "1" : "0");
  } catch {
    // Not remembered across reloads; the listeners below still update this view.
  }
  panelListeners.forEach((listener) => listener());
}

function usePanelCollapsed(): boolean {
  return useSyncExternalStore(
    (listener) => {
      panelListeners.add(listener);
      return () => panelListeners.delete(listener);
    },
    readPanelCollapsed,
    () => false,
  );
}

const DESKTOP_MEDIA_QUERY = "(min-width: 1024px)";

function useIsDesktop(): boolean {
  return useSyncExternalStore(
    (listener) => {
      if (typeof window === "undefined" || typeof window.matchMedia !== "function") return () => {};
      const mql = window.matchMedia(DESKTOP_MEDIA_QUERY);
      mql.addEventListener("change", listener);
      return () => mql.removeEventListener("change", listener);
    },
    () => (typeof window !== "undefined" && typeof window.matchMedia === "function" ? window.matchMedia(DESKTOP_MEDIA_QUERY).matches : false),
    () => false,
  );
}

export function AppShell({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const { resolvedTheme, setTheme } = useTheme();
  const live = useLiveState();
  const { state, number, control, notifyCampaignChange } = live;
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [wizardOpen, setWizardOpen] = useState(false);
  // What the Assistente handed over, for the wizard opened from its offer; none otherwise.
  const [wizardHandoff, setWizardHandoff] = useState<EnvioHandoff | undefined>(undefined);
  const openWizard = useCallback((handoff?: EnvioHandoff) => {
    setWizardHandoff(handoff);
    setWizardOpen(true);
  }, []);
  const shared = useMemo(
    () => ({ ...live, openNewEnvio: () => openWizard(), openNewEnvioFrom: openWizard }),
    [live, openWizard],
  );
  const collapsed = usePanelCollapsed();
  const isDesktop = useIsDesktop();
  const previousNumber = useRef<typeof number | null>(null);

  useEffect(() => {
    if (justConnected(previousNumber.current, number)) toast.success("Número de envio conectado");
    previousNumber.current = number;
  }, [number]);

  const section = panelSectionFor(pathname);
  const panelOpen = section !== null && !collapsed;
  const envios = useMemo(() => state?.envios ?? [], [state]);
  const dark = resolvedTheme === "dark";
  const toggleTheme = useCallback(() => setTheme(dark ? "light" : "dark"), [dark, setTheme]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setPaletteOpen((open) => !open);
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, []);

  const commands = useMemo<PaletteCommand[]>(() => {
    const live: PaletteCommand[] = envios.flatMap((envio) => {
      const { done, total } = envioProgress(envio);
      const open: PaletteCommand = {
        id: `open-${envio.id}`,
        group: "Em andamento",
        title: envio.name,
        detail: `${done} de ${total} enviadas`,
        icon: Send,
        run: () => router.push(`/campaigns/${envio.id}`),
      };
      if (envio.status === "PENDING") return [open];
      const running = envio.status === "RUNNING";
      return [
        open,
        {
          id: `control-${envio.id}`,
          group: "Em andamento",
          title: `${running ? "Pausar" : "Continuar"} ${envio.name}`,
          icon: running ? Pause : Play,
          run: () => void control(envio.id, running ? "pause" : "resume"),
        },
      ];
    });
    return [
      ...live,
      { id: "novo", group: "Ações", title: "Novo envio", detail: "Escolher um Modelo e enviar uma Planilha", icon: Plus, run: () => openWizard() },
      { id: "tema", group: "Ações", title: dark ? "Usar tema claro" : "Usar tema escuro", icon: dark ? Sun : Moon, run: toggleTheme },
      // The demo has no login to leave.
      ...(IS_DEMO
        ? []
        : [{ id: "sair", group: "Ações", title: "Sair", icon: LogOut, run: () => void signOut({ callbackUrl: "/login" }) } satisfies PaletteCommand]),
      ...[...NAV, NUMBER_ITEM].map<PaletteCommand>((item) => ({
        id: `ir-${item.href}`,
        group: "Ir para",
        title: item.label,
        icon: item.icon,
        run: () => router.push(item.href),
      })),
    ];
  }, [envios, control, dark, router, toggleTheme, openWizard]);

  return (
    <LiveStateContext.Provider value={shared}>
      <div className="flex h-dvh flex-col bg-background md:flex-row">
        <aside className="hidden w-24 shrink-0 flex-col gap-4 overflow-y-auto border-r bg-sidebar py-4 md:flex">
          <span className="mx-auto">
            <SinalIcon size={36} />
          </span>
          <SideNav
            number={number}
            // Choosing a section that has a panel brings its panel back.
            onNavigate={(href) => panelSectionFor(href) && setPanelCollapsed(false)}
          />
        </aside>

        {section && (
          <aside
            aria-label="Painel da seção"
            className={cn("hidden shrink-0 border-r", panelOpen && "lg:block")}
          >
            <ContextPanel section={section} visible={panelOpen && isDesktop} onCollapse={() => setPanelCollapsed(true)} />
          </aside>
        )}

        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          {IS_DEMO && <DemoNotice />}
          <header className="@container/header flex shrink-0 items-center gap-3 border-b bg-card px-4 py-2">
            <span className="md:hidden">
              <SinalIcon size={28} />
            </span>
            {section && collapsed && (
              <Button
                variant="ghost"
                size="icon-xs"
                className="hidden lg:inline-flex"
                onClick={() => setPanelCollapsed(false)}
                aria-label="Mostrar painel"
              >
                <ChevronsRight />
              </Button>
            )}

            {/* What is happening now. The chip drops its details as this space narrows. */}
            <div className="@container/now flex min-w-0 flex-1 items-center gap-2 overflow-hidden text-sm text-muted-foreground">
              {!state && <Skeleton aria-hidden className="h-4 w-40" />}
              {state && envios.length === 0 && <span className="hidden truncate sm:inline">Nenhum envio em andamento</span>}
              {envios.length > 0 && <EnvioChip envio={envios[0]} onControl={control} />}
              {envios.length > 1 && <span className="hidden shrink-0 text-xs @lg/now:inline">+{envios.length - 1} em andamento</span>}
            </div>

            {/* Standing conditions. */}
            {state && (
              <span className="hidden @5xl/header:inline-flex">
                <BudgetMeter state={state} />
              </span>
            )}
            <span className="hidden md:inline-flex">
              <NumberChip number={number} />
            </span>

            <Button variant="ghost" size="icon-sm" onClick={() => setPaletteOpen(true)} aria-label="Buscar (Ctrl K)">
              <Search />
            </Button>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="ghost" size="icon-sm" aria-label="Conta">
                  <CircleUser />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem onSelect={toggleTheme}>
                  {dark ? <Sun /> : <Moon />}
                  {dark ? "Tema claro" : "Tema escuro"}
                </DropdownMenuItem>
                {!IS_DEMO && (
                  <DropdownMenuItem onSelect={() => void signOut({ callbackUrl: "/login" })}>
                    <LogOut />
                    Sair
                  </DropdownMenuItem>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
            <Button size="sm" onClick={() => openWizard()} aria-label="Novo envio">
              <Plus />
              <span className="hidden sm:inline">Novo envio</span>
            </Button>
          </header>

          <main className="min-h-0 flex-1 overflow-y-auto">
            <div className="container mx-auto px-4 py-8 sm:px-6">{children}</div>
          </main>
        </div>

        <BottomNav number={number} />

        <CommandPalette open={paletteOpen} onOpenChange={setPaletteOpen} commands={commands} />
        {wizardOpen && (
          <CampaignWizard
            open={wizardOpen}
            onOpenChange={setWizardOpen}
            handoff={wizardHandoff}
            onCampaignCreated={() => void notifyCampaignChange()}
          />
        )}
      </div>
    </LiveStateContext.Provider>
  );
}
