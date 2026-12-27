"use client";

import { Banner } from "@/components/feedback/banner";
import { SettingsRow, SettingsSection } from "@/components/settings-section";
import { Skeleton } from "@/components/ui/skeleton";
import { useConnectionType } from "@/hooks/use-connection-type";
import type { ConnectionTypeView } from "@/lib/connection-type";

const ROWS: ReadonlyArray<{ label: string; value: (view: ConnectionTypeView) => string }> = [
  { label: "Tipo de conexão", value: (view) => view.label },
  { label: "Intervalo entre mensagens", value: (view) => view.interval },
  { label: "Limite por dia", value: (view) => view.dailyLimit },
  { label: "Botões nas mensagens", value: (view) => view.buttons },
  { label: "Aprovação dos modelos", value: (view) => view.approval },
];

/** What kind of WhatsApp link the Número de envio uses and what it implies, in plain words. */
export function ConnectionTypeSection() {
  const { view, error, loading } = useConnectionType();

  return (
    <SettingsSection title="Tipo de conexão" description="Como este número está ligado ao WhatsApp e o que isso muda nos envios.">
      {error && <p role="alert" className="px-3 py-2 text-[13px] text-destructive">{error}</p>}
      {view?.risk && <Banner title="Risco de banimento" tone="warning">{view.risk}</Banner>}
      {view?.staffNote && <Banner title="Para reduzir o risco de bloqueio">{view.staffNote}</Banner>}
      {(loading || view) && ROWS.map((row) => (
        <SettingsRow key={row.label} label={row.label}>
          {view
            ? <p className="text-[13px] sm:text-right">{row.value(view)}</p>
            : <Skeleton className="h-4 w-full rounded-sm sm:ml-auto sm:w-48" />}
        </SettingsRow>
      ))}
    </SettingsSection>
  );
}
