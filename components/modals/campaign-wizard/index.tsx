"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Check } from "lucide-react";
import { cn } from "cn";

import { Banner } from "@/components/feedback/banner";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { ConfirmationModal } from "@/components/modals/confirmation-modal";
import { handoffStart, type WizardStep } from "@/lib/envio-handoff";
import { campoNames, defaultEnvioName, discardDescription, sendPreparationInput } from "@/lib/envio-wizard-view";
import { templateImageSource } from "@/lib/template-image-view";
import { templateTitle } from "@/lib/template-view";
import type { EnvioHandoff, SharedValues } from "@/types/envio";
import type { TemplateSummary } from "@/types/template";
import { StepConfira } from "./step-confira";
import { StepMensagem } from "./step-mensagem";
import { StepPlanilha, type PlanilhaState } from "./step-planilha";

interface CampaignWizardProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCampaignCreated?: () => void;
  /** What a caller already knows (the Assistente): Novo envio opens on the furthest step it satisfies. */
  handoff?: EnvioHandoff;
}

/** Short labels for the stepper; the title uses the full name of each step. */
const STEPS = ["Modelo", "Planilha", "Confira"] as const;
const STEP_TITLES = ["Modelo de mensagem", "Planilha", "Confira"] as const;

export function CampaignWizard({
  open,
  onOpenChange,
  onCampaignCreated,
  handoff,
}: CampaignWizardProps): React.ReactElement {
  const [step, setStep] = useState<WizardStep>(1);
  const [templates, setTemplates] = useState<TemplateSummary[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [templateId, setTemplateId] = useState<string | null>(null);
  const [name, setName] = useState("");
  // Once the Operator types a name, choosing another Modelo no longer replaces it.
  const [nameEdited, setNameEdited] = useState(false);
  const [planilha, setPlanilha] = useState<PlanilhaState | null>(null);
  const [sending, setSending] = useState(false);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [pendingTemplateId, setPendingTemplateId] = useState<string | null>(null);
  // A handoff's Shared Values, waiting for a Planilha (and kept for Trocar planilha).
  const [seedSharedValues, setSeedSharedValues] = useState<SharedValues>({});
  // Why a handoff landed earlier than it asked; cleared once the Operator moves on.
  const [notice, setNotice] = useState<string | null>(null);
  const handoffApplied = useRef(false);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    async function load(): Promise<void> {
      try {
        const response = await fetch("/api/templates");
        if (!response.ok) throw new Error("templates request failed");
        const data = (await response.json()) as { templates: TemplateSummary[] };
        if (cancelled) return;
        setTemplates(data.templates);
        setLoadError(null);
      } catch {
        if (!cancelled) setLoadError("Não foi possível carregar os modelos de mensagem.");
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, [open]);

  // A handoff is applied once per opening, as soon as the Modelos are known.
  useEffect(() => {
    if (!open || !handoff || !templates || handoffApplied.current) return;
    handoffApplied.current = true;
    const start = handoffStart(handoff, templates);
    const chosen = templates.find((t) => t.id === start.templateId);
    setTemplateId(start.templateId);
    if (handoff.name) { setName(handoff.name); setNameEdited(true); }
    else if (chosen) setName(defaultEnvioName(chosen.name, new Date()));
    setSeedSharedValues(start.sharedValues);
    setPlanilha(start.planilha);
    setNotice(start.notice);
    setStep(start.step);
  }, [open, handoff, templates]);

  const template = templates?.find((t) => t.id === templateId) ?? null;
  const campos = useMemo(() => (template ? campoNames(template) : []), [template]);
  const discardText = discardDescription({ modelo: templateId !== null, name: name.trim() !== "", planilha: planilha !== null });

  const prepareInput = useMemo(
    () => (template && planilha ? sendPreparationInput(template.id, planilha) : null),
    [template, planilha]
  );

  function reset(): void {
    setStep(1);
    setTemplateId(null);
    setName("");
    setNameEdited(false);
    setPlanilha(null);
    setSending(false);
    setConfirmDiscard(false);
    setPendingTemplateId(null);
    setSeedSharedValues({});
    setNotice(null);
    // The next opening fetches the Modelos again, so a handoff never meets a stale list.
    setTemplates(null);
    handoffApplied.current = false;
  }

  function goTo(next: WizardStep): void {
    setNotice(null);
    setStep(next);
  }

  function close(): void {
    reset();
    onOpenChange(false);
  }

  // Esc, a click outside, the close button and Cancelar all land here: never
  // drop a chosen Modelo, a name or a Planilha without asking, and never close
  // while the Envio is being sent.
  function requestClose(): void {
    if (sending) return;
    if (discardText) setConfirmDiscard(true);
    else close();
  }

  function applyTemplate(id: string): void {
    if (id !== templateId) {
      setPlanilha(null);
      setSeedSharedValues({});
    }
    setTemplateId(id);
    const chosen = templates?.find((t) => t.id === id);
    if (chosen && !nameEdited) setName(defaultEnvioName(chosen.name, new Date()));
  }

  function handleSelectTemplate(id: string): void {
    if (id === templateId) return;
    if (planilha) setPendingTemplateId(id);
    else applyTemplate(id);
  }

  const pendingTemplate = templates?.find((t) => t.id === pendingTemplateId) ?? null;

  // A closed prompt has no trigger to hand focus back to, so focus would fall
  // to the page and Esc would stop reaching the wizard. Put it back in place.
  function refocus(elementId: string): void {
    requestAnimationFrame(() => document.getElementById(elementId)?.focus());
  }

  // The prompts sit beside the wizard's Dialog, not inside it, so each keeps its own layer.
  return (
    <>
      <Dialog open={open} onOpenChange={(next) => (next ? onOpenChange(true) : requestClose())}>
        <DialogContent id="novo-envio" className="max-h-[90vh] w-[95vw] overflow-y-auto sm:max-w-[700px] [&>*]:min-w-0">
          <DialogHeader>
            <DialogTitle className="pr-8 text-base sm:text-lg">
              Novo envio – Passo {step}: {STEP_TITLES[step - 1]}
            </DialogTitle>
          </DialogHeader>

          <ol className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1 py-2" aria-label="Passos">
            {STEPS.map((label, index) => {
              const number = index + 1;
              const done = number < step;
              return (
                <li key={label} className="flex items-center gap-2" aria-current={number === step ? "step" : undefined}>
                  <span
                    aria-hidden
                    className={cn(
                      "flex h-7 w-7 items-center justify-center rounded-full text-xs font-medium",
                      number === step
                        ? "bg-neutral-900 text-white dark:bg-white dark:text-neutral-900"
                        : done
                          ? "bg-green-600 text-white"
                          : "bg-neutral-200 text-neutral-600 dark:bg-neutral-800 dark:text-neutral-400"
                    )}
                  >
                    {done ? <Check className="h-3.5 w-3.5" /> : number}
                  </span>
                  <span className="text-xs text-neutral-600 dark:text-neutral-400">
                    <span className="sr-only">Passo {number}: </span>
                    {label}
                    {done && <span className="sr-only"> (concluído)</span>}
                  </span>
                  {number < STEPS.length && (
                    <span aria-hidden className="mx-1 hidden h-px w-6 bg-neutral-300 sm:block dark:bg-neutral-700" />
                  )}
                </li>
              );
            })}
          </ol>

          {notice && (
            <div role="status">
              <Banner tone="warning">{notice}</Banner>
            </div>
          )}

          {step === 1 && (
            <StepMensagem
              templates={templates}
              loadError={loadError}
              selectedId={templateId}
              name={name}
              planilhaLoaded={planilha !== null}
              onSelect={handleSelectTemplate}
              onNameChange={(value) => {
                setName(value);
                setNameEdited(true);
              }}
              onNext={() => goTo(2)}
              onCancel={requestClose}
            />
          )}
          {step === 2 && (
            <StepPlanilha
              campos={campos}
              value={planilha}
              initialSharedValues={seedSharedValues}
              onChange={setPlanilha}
              onNext={() => goTo(3)}
              onBack={() => goTo(1)}
            />
          )}
          {step === 3 && prepareInput && template && (
            <StepConfira
              input={prepareInput}
              planilhaHeaders={planilha?.headers ?? []}
              image={templateImageSource(template)}
              templateTitle={templateTitle(template.name)}
              name={name}
              preparedByAssistant={handoff !== undefined && !handoff.replacesDraftId}
              replacesDraftId={handoff?.replacesDraftId}
              onSendingChange={setSending}
              onBack={() => goTo(2)}
              onSent={() => {
                onCampaignCreated?.();
                close();
              }}
            />
          )}
        </DialogContent>
      </Dialog>

      <ConfirmationModal
        open={confirmDiscard}
        onOpenChange={(next) => {
          setConfirmDiscard(next);
          if (!next) refocus("novo-envio");
        }}
        title="Descartar este envio?"
        description={discardText ?? ""}
        confirmLabel="Descartar"
        cancelLabel="Voltar ao envio"
        variant="destructive"
        onConfirm={close}
      />
      <ConfirmationModal
        open={pendingTemplate !== null}
        onOpenChange={(next) => {
          if (!next) {
            setPendingTemplateId(null);
            refocus("novo-envio");
          }
        }}
        title="Trocar o Modelo de mensagem?"
        description={`A Planilha carregada (${planilha?.fileName ?? ""}) será retirada, porque os Campos de ${pendingTemplate ? templateTitle(pendingTemplate.name) : "outro Modelo"} podem ser outros. Depois, carregue a Planilha de novo.`}
        confirmLabel="Trocar o Modelo"
        cancelLabel="Manter o Modelo"
        onConfirm={() => {
          if (pendingTemplateId) applyTemplate(pendingTemplateId);
          setPendingTemplateId(null);
        }}
      />
    </>
  );
}
