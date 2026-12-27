/**
 * What the Início page shows: the greeting, the Primeiros passos checklist and
 * the "Continue de onde parou" list. Pure; client-safe.
 */

import { envioProgress, type LiveEnvio } from "@/components/app-shell/live-state";
import type { CampaignStatusType } from "@/types/campaign";

export function greetingFor(hour: number): string {
  if (hour >= 5 && hour < 12) return "Bom dia";
  if (hour >= 12 && hour < 18) return "Boa tarde";
  return "Boa noite";
}

export type FirstStep = {
  id: "numero" | "modelo" | "envio";
  label: string;
  /** Where the step is done; null when it opens the Novo envio wizard instead. */
  href: string | null;
  done: boolean;
};

export type FirstStepsView = { steps: FirstStep[]; done: number; total: number; finished: boolean };

export function firstSteps(input: {
  numberConnected: boolean;
  templateCount: number;
  envioCount: number;
}): FirstStepsView {
  const steps: FirstStep[] = [
    { id: "numero", label: "Conectar o Número de envio", href: "/sender-number", done: input.numberConnected },
    { id: "modelo", label: "Criar o primeiro modelo", href: "/templates?novo=1", done: input.templateCount > 0 },
    { id: "envio", label: "Fazer o primeiro envio", href: null, done: input.envioCount > 0 },
  ];
  const done = steps.filter((step) => step.done).length;
  return { steps, done, total: steps.length, finished: done === steps.length };
}

/** A DRAFT Envio, as /api/campaigns?status=DRAFT lists it. */
export type DraftEnvio = { id: string; name: string; totalContacts: number };

export type ResumeItem = {
  id: string;
  name: string;
  status: CampaignStatusType;
  detail: string;
  action: string;
  href: string;
  /** Share of the Envio already sent; null for a draft. */
  percent: number | null;
};

const MAX_RESUME_ITEMS = 4;

function liveItem(envio: LiveEnvio): ResumeItem {
  const { done, total, percent } = envioProgress(envio);
  const base = { id: envio.id, name: envio.name, status: envio.status, href: `/campaigns/${envio.id}`, percent };
  switch (envio.status) {
    case "PAUSED":
      return { ...base, detail: `Pausado em ${done} de ${total}`, action: "Continuar" };
    case "PENDING":
      return { ...base, detail: "Na fila para começar", action: "Acompanhar" };
    default:
      return { ...base, detail: `${done} de ${total} enviadas`, action: "Acompanhar" };
  }
}

/** Envios in flight first, then drafts, kept short. */
export function resumeItems(live: LiveEnvio[], drafts: DraftEnvio[]): ResumeItem[] {
  const draftItems = drafts.map<ResumeItem>((draft) => ({
    id: draft.id,
    name: draft.name,
    status: "DRAFT",
    detail: `Rascunho · ${draft.totalContacts} destinatários`,
    action: "Abrir",
    href: `/campaigns/${draft.id}`,
    percent: null,
  }));
  return [...live.map(liveItem), ...draftItems].slice(0, MAX_RESUME_ITEMS);
}
