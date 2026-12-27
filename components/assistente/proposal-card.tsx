"use client";

/**
 * The Assistente's proposed Modelo: an editable draft the Operator saves or
 * turns down. Nothing is saved until they accept: that is the only way the
 * Assistente leads to a write, through the Modelos screen's own path.
 */
import { useId, useState } from "react";

import { ChatCard, FieldError, FieldHint } from "@/components/assistente/card-parts";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import type { ModeloProposal } from "@/lib/assistant-modelo-tools";
import {
  acceptProposal,
  proposalDraft,
  proposalProblems,
  proposalStart,
  type AcceptOutcome,
  type ProposalState,
  type SaveTemplate,
} from "@/lib/assistente-proposal";
import { SHARED_VALUE_MAX_LENGTH } from "@/lib/shared-value";
import { TEMPLATE_BODY_MAX_LENGTH, type TemplateRuleViolation } from "@/lib/template-rules";
import { isTemplateTopic, TEMPLATE_TOPICS } from "@/lib/template-topics";
import { templateTitle } from "@/lib/template-view";
import type { EnvioHandoff } from "@/types/envio";
import type { TemplateSummary } from "@/types/template";

export type ProposalDecision = "accepted" | "refused" | null;

/** The card's accept as POST /api/templates answers it, read as createTemplates' result. */
export const saveThroughModelos: SaveTemplate = async (draft) => {
  const response = await fetch("/api/templates", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ name: draft.name, body: draft.body, variables: draft.variables, topic: draft.topic }),
  });
  const data = (await response.json().catch(() => ({}))) as {
    template?: TemplateSummary;
    violations?: TemplateRuleViolation[];
  };
  if (response.status === 201 && data.template) return { ok: true, template: data.template };
  if (response.status === 422 && Array.isArray(data.violations)) return { ok: false, violations: data.violations };
  throw new Error(`POST /api/templates answered ${response.status}`);
};

export function ProposalCard({
  proposta,
  activeNames,
  decision,
  locked,
  superseded,
  save = saveThroughModelos,
  onSaved,
  onReady,
  onRefuse,
}: {
  proposta: ModeloProposal;
  /** Names of the active Modelos, so a clash shows on the card before accepting. */
  activeNames: readonly string[];
  decision: ProposalDecision;
  /** While a reply streams: the card can't be acted on. */
  locked: boolean;
  /** A newer card replaced this one before the Operator decided. */
  superseded: boolean;
  save?: SaveTemplate;
  /** The Modelo was saved, approved or Em análise. */
  onSaved: (template: TemplateSummary) => void;
  /** The saved Modelo is Aprovado: Novo envio opens with it. */
  onReady: (handoff: EnvioHandoff) => void;
  onRefuse: () => void;
}): React.ReactElement {
  const [state, setState] = useState<ProposalState>(() => proposalStart(proposta));
  const [saving, setSaving] = useState(false);
  const [serverViolations, setServerViolations] = useState<TemplateRuleViolation[]>([]);
  const [outcome, setOutcome] = useState<Exclude<AcceptOutcome, { kind: "refused" }> | null>(null);
  const [failed, setFailed] = useState(false);

  const variables = proposalDraft(state).variables;
  const problems = [...proposalProblems(state, activeNames), ...serverViolations];
  const messagesFor = (match: (v: TemplateRuleViolation) => boolean) =>
    Array.from(new Set(problems.filter(match).map((v) => v.message)));
  const cardId = useId();
  const id = (field: string) => `${cardId}-${field}`;

  function update(patch: Partial<ProposalState>) {
    setServerViolations([]);
    setFailed(false);
    setState((current) => ({ ...current, ...patch }));
  }

  async function accept() {
    setSaving(true);
    setFailed(false);
    try {
      const result = await acceptProposal(state, save);
      if (result.kind === "refused") {
        setServerViolations(result.violations);
        return;
      }
      setOutcome(result);
      onSaved(result.template);
      if (result.kind === "ready") onReady(result.handoff);
    } catch {
      setFailed(true);
    } finally {
      setSaving(false);
    }
  }

  if (outcome || decision !== null || superseded) {
    const line = outcome
      ? outcome.kind === "ready"
        ? `Modelo ${templateTitle(outcome.template.name)} salvo e aberto no Novo envio. Nada foi enviado: confira tudo lá antes de enviar.`
        : `Modelo ${templateTitle(outcome.template.name)} salvo e Em análise. Quando estiver Aprovado, escolha-o no Novo envio.`
      : decision === "accepted"
        ? "Modelo salvo. Ele está em Modelos de mensagem."
        : decision === "refused"
        ? "Modelo novo recusado. Nada foi salvo. Diga no chat o que o aviso precisa."
        : "Há uma sugestão mais nova abaixo. Nada foi salvo.";
    return (
      <p role="status" className="border-l-2 pl-3 text-sm text-muted-foreground">
        {line}
      </p>
    );
  }

  const nameMessages = messagesFor((v) => v.field === "name");
  const bodyMessages = messagesFor((v) => v.field === "body");
  const disabled = locked || saving;

  return (
    <ChatCard
      title="Salvar um Modelo de mensagem novo?"
      description={
        <p>
          O Assistente propõe este Modelo novo. Confira e edite o que precisar: nada é salvo antes de você aceitar, e
          ele passa pela aprovação como qualquer outro Modelo.
        </p>
      }
      footer={
        <>
          <Button variant="outline" size="sm" disabled={disabled} onClick={onRefuse}>
            Recusar
          </Button>
          <Button size="sm" disabled={disabled || problems.length > 0} aria-busy={saving} onClick={() => void accept()}>
            {saving ? "Salvando" : "Salvar Modelo"}
          </Button>
        </>
      }
    >
      <fieldset disabled={disabled} className="grid gap-4">
        <legend className="sr-only">Modelo de mensagem proposto</legend>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="grid content-start gap-1.5">
            <Label htmlFor={id("nome")}>Nome do modelo</Label>
            <Input
              id={id("nome")}
              value={state.nome}
              autoComplete="off"
              aria-invalid={nameMessages.length > 0}
              aria-describedby={nameMessages.length > 0 ? id("nome-erros") : undefined}
              onChange={(event) => update({ nome: event.target.value })}
            />
            <FieldError id={id("nome-erros")} messages={nameMessages} />
          </div>
          <div className="grid content-start gap-1.5">
            <Label htmlFor={id("assunto")}>Assunto</Label>
            <Select
              value={state.assunto}
              onValueChange={(value) => {
                if (isTemplateTopic(value)) update({ assunto: value });
              }}
            >
              <SelectTrigger id={id("assunto")} className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {TEMPLATE_TOPICS.map((topic) => (
                  <SelectItem key={topic.id} value={topic.id}>
                    {topic.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>

        <div className="grid gap-1.5">
          <Label htmlFor={id("texto")}>Texto da mensagem</Label>
          <Textarea
            id={id("texto")}
            rows={5}
            value={state.texto}
            // A little over the limit, so the rule's own message explains it instead of the field going silent.
            maxLength={TEMPLATE_BODY_MAX_LENGTH + 100}
            aria-invalid={bodyMessages.length > 0}
            aria-describedby={id("texto-ajuda")}
            onChange={(event) => update({ texto: event.target.value })}
          />
          <FieldHint id={id("texto-ajuda")}>
            Cada parte que muda é um Campo entre duas chaves, como {"{{data}}"}. {state.texto.length} de{" "}
            {TEMPLATE_BODY_MAX_LENGTH} caracteres.
          </FieldHint>
          <FieldError id={id("texto-erros")} messages={bodyMessages} />
        </div>

        {variables.map(({ name, example }, position) => {
          const exampleMessages = messagesFor(
            (v) => v.field === "variables" && v.variable === name && v.code !== "shared_value",
          );
          const valueMessages = messagesFor((v) => v.code === "shared_value" && v.variable === name);
          return (
            <fieldset key={name} className="grid gap-3 border p-3 sm:grid-cols-2">
              <legend className="px-1 font-mono text-xs">{name}</legend>
              <div className="grid content-start gap-1">
                <Label htmlFor={id(`exemplo-${position}`)}>Exemplo</Label>
                <Input
                  id={id(`exemplo-${position}`)}
                  value={example}
                  aria-invalid={exampleMessages.length > 0}
                  onChange={(event) => update({ exemplos: { ...state.exemplos, [name]: event.target.value } })}
                />
                <FieldError messages={exampleMessages} />
              </div>
              <div className="grid content-start gap-1">
                <Label htmlFor={id(`valor-${position}`)}>Mesmo valor para todos</Label>
                <Input
                  id={id(`valor-${position}`)}
                  value={state.valores[name] ?? ""}
                  maxLength={SHARED_VALUE_MAX_LENGTH + 20}
                  placeholder="Vem da Planilha"
                  aria-invalid={valueMessages.length > 0}
                  onChange={(event) => update({ valores: { ...state.valores, [name]: event.target.value } })}
                />
                <FieldError messages={valueMessages} />
              </div>
            </fieldset>
          );
        })}

        {failed && <FieldError messages={["Não foi possível salvar o Modelo agora. Tente de novo."]} />}
      </fieldset>
    </ChatCard>
  );
}
