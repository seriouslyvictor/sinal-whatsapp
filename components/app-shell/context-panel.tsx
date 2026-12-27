"use client";

// Beside the navigation on wide screens: the latest Envios or the Modelos by
// Assunto, one click away. Other sections have no panel.

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { Suspense, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { ChevronsLeft } from "lucide-react";
import { cn } from "cn";

import { LiveStateContext, mergeLiveEnvios } from "@/components/app-shell/live-state";
import StatusMark from "@/components/react-bits/status-mark";
import { UpdatedAgo } from "@/components/feedback/updated-ago";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useVisibilityPoll } from "@/hooks/use-visibility-poll";
import { campaignStatusDisplay } from "@/lib/status-display";
import { focusRing, transition } from "@/components/app-shell/nav-parts";
import { envioPanelDetail, envioPanelSections } from "@/lib/envio-panel-view";
import { groupByTopic } from "@/lib/template-topics";
import { templateTitle } from "@/lib/template-view";
import type { Campaign, CampaignListResponse } from "@/types/campaign";
import type { TemplateSummary } from "@/types/template";

/** Dispatched on `window` when a Modelo is created, so the panel reloads. */
export const TEMPLATES_CHANGED = "sinal:templates-changed";

export type PanelSection = "envios" | "modelos";

export function panelSectionFor(pathname: string): PanelSection | null {
  if (pathname.startsWith("/campaigns")) return "envios";
  if (pathname.startsWith("/templates")) return "modelos";
  return null;
}

function PanelNote({ children }: { children: React.ReactNode }) {
  return <p className="p-4 text-sm text-muted-foreground">{children}</p>;
}

function PanelLoading() {
  return (
    <div role="status" aria-busy="true" aria-label="Carregando" className="grid gap-3 p-4">
      {["w-1/3", "w-full", "w-5/6", "w-full", "w-2/3"].map((width, i) => (
        <Skeleton key={i} className={cn("h-4", width)} />
      ))}
    </div>
  );
}

function PanelGroup({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="border-b py-3 last:border-b-0">
      <h3 className="px-4 pb-1 text-xs font-semibold text-primary">{title}</h3>
      <ul>{children}</ul>
    </section>
  );
}

function PanelLink({
  href,
  current,
  scroll,
  children,
}: {
  href: string;
  current: boolean;
  scroll?: boolean;
  children: React.ReactNode;
}) {
  return (
    <li>
      <Link
        href={href}
        scroll={scroll}
        aria-current={current ? "page" : undefined}
        className={cn(
          "block border-l-2 px-4 py-2 text-sm",
          current ? "border-primary bg-primary/10" : "border-transparent hover:bg-muted",
          transition,
          focusRing,
        )}
      >
        {children}
      </Link>
    </li>
  );
}

function EnviosPanelBody({ visible }: { visible: boolean }) {
  const pathname = usePathname();
  const live = useContext(LiveStateContext);
  const campaignVersion = live?.campaignVersion ?? 0;
  const [envios, setEnvios] = useState<Campaign[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [updatedAt, setUpdatedAt] = useState<Date | null>(null);
  const requestRef = useRef<AbortController | null>(null);

  const cancel = useCallback(() => {
    requestRef.current?.abort();
    requestRef.current = null;
  }, []);

  const load = useCallback(async (force = false) => {
    if (requestRef.current) {
      if (!force) return;
      requestRef.current.abort();
      requestRef.current = null;
    }
    const controller = new AbortController();
    requestRef.current = controller;
    try {
      const response = await fetch("/api/campaigns?limit=30", { cache: "no-store", signal: controller.signal });
      const data: CampaignListResponse = await response.json();
      if (controller.signal.aborted) return;
      if (!response.ok || !data.success) throw new Error("list failed");
      setEnvios(data.data);
      setUpdatedAt(new Date());
      setFailed(false);
    } catch {
      if (controller.signal.aborted) return;
      setFailed(true);
    } finally {
      if (requestRef.current === controller) requestRef.current = null;
    }
  }, []);

  // Load when the panel becomes visible or when a campaign mutation/transition occurs.
  useEffect(() => {
    if (!visible) {
      cancel();
      return;
    }
    void load(true);
    return cancel;
  }, [visible, campaignVersion, load, cancel]);

  // Refresh once when the tab regains focus while the panel is visible; live
  // active-campaign progress is pushed by LiveStateContext without a 5s poll.
  useVisibilityPoll(() => load(false), null, {
    enabled: visible,
    skipInitial: true,
    onResume: () => load(true),
    onCleanup: cancel,
  });

  const displayEnvios = useMemo(
    () => (envios ? mergeLiveEnvios(envios, live?.state?.envios) : null),
    [envios, live?.state?.envios],
  );

  if (!displayEnvios) {
    return failed ? <PanelNote>Não foi possível carregar os envios.</PanelNote> : <PanelLoading />;
  }
  const sections = envioPanelSections(displayEnvios);
  if (sections.length === 0) return <PanelNote>Nenhum envio ainda. Use Novo envio para começar.</PanelNote>;

  return (
    <>
      <p className="px-4 pt-3">
        <UpdatedAgo at={updatedAt} />
      </p>
      {sections.map((section) => (
        <PanelGroup key={section.title} title={section.title}>
          {section.envios.map((envio) => {
            const href = `/campaigns/${envio.id}`;
            const status = campaignStatusDisplay(envio.status);
            return (
              <PanelLink key={envio.id} href={href} current={pathname === href}>
                <span className="flex items-center justify-between gap-2">
                  <span className="truncate font-medium">{envio.name}</span>
                  <StatusMark status={status.status} ariaLabel={status.label} size={14} />
                </span>
                <span className="block truncate text-xs text-muted-foreground">{envioPanelDetail(envio)}</span>
              </PanelLink>
            );
          })}
        </PanelGroup>
      ))}
    </>
  );
}

function ModelosPanelBody() {
  const picked = useSearchParams().get("modelo");
  const [templates, setTemplates] = useState<TemplateSummary[] | null>(null);
  const [failed, setFailed] = useState(false);

  const load = useCallback(async () => {
    try {
      const response = await fetch("/api/templates", { cache: "no-store" });
      if (!response.ok) throw new Error("list failed");
      const data: { templates: TemplateSummary[] } = await response.json();
      setTemplates(data.templates);
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }, []);

  useEffect(() => {
    void load();
    const reload = () => void load();
    window.addEventListener(TEMPLATES_CHANGED, reload);
    return () => window.removeEventListener(TEMPLATES_CHANGED, reload);
  }, [load]);

  if (!templates) {
    return failed ? <PanelNote>Não foi possível carregar os modelos.</PanelNote> : <PanelLoading />;
  }
  if (templates.length === 0) return <PanelNote>Nenhum modelo ainda.</PanelNote>;

  return (
    <>
      {groupByTopic(templates).map((group) => (
        <PanelGroup key={group.topic} title={`${group.label} (${group.items.length})`}>
          {group.items.map((template) => (
            <PanelLink
              key={template.id}
              href={`/templates?modelo=${template.id}`}
              scroll={false}
              current={picked === template.id}
            >
              {templateTitle(template.name)}
              {template.approvalStatus !== "APPROVED" && (
                <span className="block text-xs text-muted-foreground">
                  {template.approvalStatus === "PENDING" ? "Em análise" : "Recusado"}
                </span>
              )}
            </PanelLink>
          ))}
        </PanelGroup>
      ))}
    </>
  );
}

export function ContextPanel({
  section,
  visible = true,
  onCollapse,
}: {
  section: PanelSection;
  visible?: boolean;
  onCollapse: () => void;
}) {
  const title = section === "envios" ? "Envios" : "Modelos";
  return (
    <nav aria-label={`${title} recentes`} className="flex h-full w-72 flex-col">
      <div className="flex items-center justify-between p-3 pl-4">
        <h2 className="font-semibold">{title}</h2>
        <Button variant="ghost" size="icon-xs" onClick={onCollapse} aria-label={`Recolher painel de ${title}`}>
          <ChevronsLeft />
        </Button>
      </div>
      <div className="flex-1 overflow-y-auto border-t">
        <Suspense fallback={<PanelLoading />}>
          {section === "envios" ? <EnviosPanelBody visible={visible} /> : <ModelosPanelBody />}
        </Suspense>
      </div>
    </nav>
  );
}
