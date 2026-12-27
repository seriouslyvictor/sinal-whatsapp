"use client";

import { AlertCircle, Loader2 } from "lucide-react";
import { cn } from "cn";

import { TemplateBody } from "@/components/envio/template-body";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { MessageBubble } from "@/components/envio/message-bubble";
import { Button } from "@/components/ui/button";
import { panel } from "@/components/templates/frame";
import { ENVIO_NAME_MAX_LENGTH, isSelectableTemplate, mensagemBlocker } from "@/lib/envio-wizard-view";
import { templateImageSource } from "@/lib/template-image-view";
import { approvalBadge, templateTitle } from "@/lib/template-view";
import type { TemplateSummary } from "@/types/template";

interface StepMensagemProps {
  templates: TemplateSummary[] | null;
  loadError: string | null;
  selectedId: string | null;
  name: string;
  /** A Planilha is loaded: choosing another Modelo will take it out. */
  planilhaLoaded: boolean;
  onSelect: (id: string) => void;
  onNameChange: (name: string) => void;
  onNext: () => void;
  onCancel: () => void;
}

export function StepMensagem({
  templates,
  loadError,
  selectedId,
  name,
  planilhaLoaded,
  onSelect,
  onNameChange,
  onNext,
  onCancel,
}: StepMensagemProps): React.ReactElement {
  const selected = templates?.find((t) => t.id === selectedId) ?? null;
  const selectedImage = selected ? templateImageSource(selected) : null;
  const blocker = mensagemBlocker({ template: selected, name });

  return (
    <div className="space-y-6">
      <div className="space-y-2">
        <p id="modelo-titulo" className="text-sm font-medium">Modelo de mensagem</p>
        {planilhaLoaded && (
          <p className="text-xs text-neutral-600 dark:text-neutral-400">
            Trocar o Modelo retira a Planilha já carregada.
          </p>
        )}
        {loadError && (
          <Alert variant="destructive">
            <AlertCircle className="h-4 w-4" />
            <AlertDescription>{loadError}</AlertDescription>
          </Alert>
        )}
        {!templates && !loadError && (
          <p className="flex items-center gap-2 text-sm text-neutral-600 dark:text-neutral-400">
            <Loader2 className="h-4 w-4 animate-spin" /> Carregando modelos...
          </p>
        )}
        {templates && templates.length === 0 && (
          <p className="text-sm text-neutral-600 dark:text-neutral-400">
            Ainda não há modelos de mensagem. Crie um na tela Modelos.
          </p>
        )}
        {templates && templates.length > 0 && (
          <RadioGroup value={selectedId ?? ""} onValueChange={onSelect} aria-labelledby="modelo-titulo" className="gap-2">
            {templates.map((template) => {
              const selectable = isSelectableTemplate(template);
              const badge = approvalBadge(template.approvalStatus, template.approvalSimulated);
              const isSelected = template.id === selectedId;
              return (
                <div key={template.id}
                    className={cn(
                      "flex w-full items-center gap-3 rounded-lg border px-4 py-3 text-left text-sm transition-colors duration-150",
                      !selectable && "opacity-50",
                      isSelected
                        ? "border-neutral-900 bg-neutral-50 dark:border-white dark:bg-neutral-900"
                        : "border-neutral-200 hover:border-neutral-300 dark:border-neutral-800 dark:hover:border-neutral-700"
                    )}
                  >
                    <RadioGroupItem id={`modelo-${template.id}`} value={template.id} disabled={!selectable} />
                    <Label htmlFor={`modelo-${template.id}`} className="flex flex-1 items-center justify-between gap-3">
                    <span className="font-medium">{templateTitle(template.name)}</span>
                    <span className="text-xs text-neutral-600 dark:text-neutral-400">
                      {selectable ? badge.label : `${badge.label}: ainda não pode ser usado`}
                    </span>
                    </Label>
                </div>
              );
            })}
          </RadioGroup>
        )}
      </div>

      {selected && (
        <div className={cn(panel, "p-4")}>
          <p className="mb-2 text-xs font-medium text-neutral-600 dark:text-neutral-400">
            Texto da mensagem
          </p>
          <MessageBubble image={selectedImage}>
            <TemplateBody body={selected.body} preview />
          </MessageBubble>
        </div>
      )}

      <div className="space-y-2">
        <Label htmlFor="envio-name">Nome do envio</Label>
        <Input
          id="envio-name"
          value={name}
          maxLength={ENVIO_NAME_MAX_LENGTH}
          placeholder="Ex.: Aviso para a turma de segunda"
          aria-describedby="envio-name-ajuda"
          onChange={(e) => onNameChange(e.target.value)}
        />
        <p id="envio-name-ajuda" className="text-xs text-neutral-600 dark:text-neutral-400">
          Serve para você encontrar o envio depois. Os Destinatários não veem este nome.
        </p>
      </div>

      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-end">
        <p id="mensagem-bloqueio" aria-live="polite" className="text-sm text-neutral-600 empty:hidden sm:mr-auto dark:text-neutral-400">
          {blocker}
        </p>
        <Button type="button" variant="outline" onClick={onCancel}>
          Cancelar
        </Button>
        <Button
          type="button"
          disabled={blocker !== null}
          aria-describedby={blocker ? "mensagem-bloqueio" : undefined}
          onClick={onNext}
        >
          Continuar
        </Button>
      </div>
    </div>
  );
}
