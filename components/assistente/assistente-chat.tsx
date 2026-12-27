"use client";

/**
 * The Assistente on Início (docs/architecture.md): useChat on /api/assistant, with tool
 * results drawn as cards instead of prose (an offered Modelo, a proposed one,
 * the Planilha). A Planilha's rows stay here and never join the conversation:
 * the model gets only its headers and masked sample rows, beside the messages,
 * when the existing matcher left a gap. From a pasted list, only the lines the
 * parser could not read go to the model, and its answers fill the same table,
 * marked, with every line nobody placed listed under it.
 *
 * The conversation lives only in this component: nothing of it is stored.
 * The chat prepares; Novo envio and Confira stay the only way to send.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { useChat } from "@ai-sdk/react";
import { DefaultChatTransport, generateId, type UIMessage } from "ai";
import { ArrowDown, CalendarDays, ClipboardPaste, Clock, Paperclip, SendHorizontal, Sheet, Square, Users } from "lucide-react";

import { useShellLiveState } from "@/components/app-shell/live-state";
import {
  AssistenteTurnStatus,
  AssistenteWelcome,
  type AssistenteSuggestion,
  type OrbState,
} from "@/components/assistente/assistente-orb";
import { ColarDialog } from "@/components/assistente/colar-dialog";
import { OfferCard, type OfferDecision, type OfferOutcome } from "@/components/assistente/offer-card";
import { PlanilhaCard } from "@/components/assistente/planilha-card";
import { ProposalCard } from "@/components/assistente/proposal-card";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import {
  acceptedReadings,
  coladaAsTable,
  coladaForTurn,
  editColadaCell,
  NO_COLADA_CORRECTIONS,
  readPastedText,
  type ColadaCorrections,
  type ColadaForModel,
  type ColadaRead,
} from "@/lib/assistente-colada";
import {
  acceptedMatchings,
  NO_CORRECTIONS,
  planilhaAsEdited,
  planilhaForTurn,
  planilhaHandoff,
  readPlanilha,
  type PlanilhaCorrections,
  type PlanilhaForModel,
} from "@/lib/assistente-planilha";
import { activeToolAction, assistenteProblem, latestOffer, latestProposal } from "@/lib/assistente-view";
import { ASSISTANT_LIMITS } from "@/lib/assistant-limits";
import { IS_DEMO } from "@/lib/demo/config";
import { parseSpreadsheetFile, SPREADSHEET_ACCEPT } from "@/lib/spreadsheet-upload";
import type { EnvioHandoff, HandoffPlanilha, SharedValues } from "@/types/envio";
import type { TemplateSummary } from "@/types/template";

/**
 * How the reply finished, sent by /api/assistant: a safety block is told apart
 * from a failure. `planilha` marks the Operator's message that attached one.
 */
type AssistenteMessage = UIMessage<{ finishReason?: string; planilha?: string; colada?: string }>;

/** A Planilha in the chat: as read, plus the Operator's corrections. The model's matchings come from the messages. */
type ChatPlanilha = { read: HandoffPlanilha; corrections: PlanilhaCorrections };

/** A pasted list in the chat: as the parser read it, plus the Operator's corrections. The model's readings come from the messages. */
type ChatColada = { id: string; read: ColadaRead; corrections: ColadaCorrections };

/** Campos with a value on the card: those take no column. A blank one still comes from the Planilha. */
function filledValues(values: SharedValues): SharedValues {
  return Object.fromEntries(Object.entries(values).filter(([, value]) => value.trim() !== ""));
}

const NEAR_END_PX = 32;

/** Keeps the transcript at its end while a reply grows, until the Operator scrolls up. */
function useFollowEnd() {
  const scrollerRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const following = useRef(true);
  const [atEnd, setAtEnd] = useState(true);

  const goToEnd = useCallback(() => {
    const scroller = scrollerRef.current;
    if (scroller) scroller.scrollTop = scroller.scrollHeight;
  }, []);

  const onScroll = useCallback(() => {
    const scroller = scrollerRef.current;
    if (!scroller) return;
    following.current = scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop < NEAR_END_PX;
    setAtEnd(following.current);
  }, []);

  useEffect(() => {
    if (!contentRef.current) return;
    const observer = new ResizeObserver(() => {
      if (following.current) goToEnd();
    });
    observer.observe(contentRef.current);
    return () => observer.disconnect();
  }, [goToEnd]);

  return { scrollerRef, contentRef, onScroll, atEnd, goToEnd };
}

const PRIVACY =
  "O que você escreve aqui vai para o provedor de IA configurado nesta instalação. Da Planilha, vão os títulos e três linhas de exemplo, com os telefones mascarados, e só quando falta combinar uma coluna. De uma lista colada, vão só as linhas fora do formato nome e telefone, com os nomes e telefones delas.";
const DEMO_PRIVACY = "Nesta demonstração as respostas são prontas, sem IA por trás. O que você escreve ou anexa fica no seu navegador.";

const SUGGESTIONS: AssistenteSuggestion[] = [
  { icon: Users, label: "Avisar a equipe que a reunião é dia 15 às 19h" },
  { icon: Clock, label: "Avisar que o atendimento de amanhã muda para as 20h" },
  { icon: CalendarDays, label: "Lembrar os clientes de confirmar o horário até sexta" },
];

/** Only the outcome reaches the log, never the offer itself. */
function reportOutcome(outcome: OfferOutcome): void {
  void fetch("/api/assistant/outcome", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ outcome }),
  }).catch(() => {});
}

function textOf(message: AssistenteMessage): string {
  return message.parts.flatMap((part) => (part.type === "text" ? [part.text] : [])).join("");
}

/** A reply that ends in a card: an offered Modelo or a proposed one. */
function hasCard(message: AssistenteMessage): boolean {
  return latestOffer(message) !== null || latestProposal(message) !== null;
}

/** The latest message that touched the Planilha: the table is shown again right after it. */
function touchesPlanilha(message: AssistenteMessage): boolean {
  return message.role === "user" ? Boolean(message.metadata?.planilha) : acceptedMatchings(message).length > 0;
}

export function AssistenteChat({
  templates,
  onTemplateSaved,
}: {
  templates: TemplateSummary[] | null;
  onTemplateSaved: (template: TemplateSummary) => void;
}) {
  const { openNewEnvio, openNewEnvioFrom } = useShellLiveState();
  // What the next request may carry of the Planilha. Taken, and cleared, when the request is built.
  const planilhaForRequest = useRef<PlanilhaForModel | null>(null);
  const coladaForRequest = useRef<ColadaForModel | null>(null);
  const [transport] = useState(
    () =>
      new DefaultChatTransport<AssistenteMessage>({
        api: "/api/assistant",
        // The Planilha travels beside the messages, never inside them.
        prepareSendMessagesRequest: ({ body, messages }) => {
          const planilha = planilhaForRequest.current;
          const colada = coladaForRequest.current;
          planilhaForRequest.current = null;
          coladaForRequest.current = null;
          return { body: { ...body, messages, ...(planilha && { planilha }), ...(colada && { colada }) } };
        },
      }),
  );
  const { messages, sendMessage, setMessages, regenerate, stop, status, error, clearError } = useChat<AssistenteMessage>({
    transport,
  });
  // The offer card's values as the Operator edits them, and the Modelos saved from a proposal.
  const [cardValues, setCardValues] = useState<Record<string, SharedValues>>({});
  const [savedProposals, setSavedProposals] = useState<Record<string, EnvioHandoff>>({});
  const [planilha, setPlanilha] = useState<ChatPlanilha | null>(null);
  const [planilhaError, setPlanilhaError] = useState<string | null>(null);
  const [readingFile, setReadingFile] = useState(false);
  const [colada, setColada] = useState<ChatColada | null>(null);
  const [pasting, setPasting] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const [value, setValue] = useState("");
  const [decisions, setDecisions] = useState<Record<string, OfferDecision>>({});
  // Turning an offer down hands the composer back, ready to say what the notice needs.
  const [focusComposer, setFocusComposer] = useState(0);

  const { scrollerRef, contentRef, onScroll, atEnd, goToEnd } = useFollowEnd();
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    const el = textareaRef.current;
    if (!focusComposer || !el) return;
    el.focus();
    el.setSelectionRange(el.value.length, el.value.length);
  }, [focusComposer]);

  const busy = status === "submitted" || status === "streaming";
  const last = messages.at(-1);
  const problem = busy
    ? null
    : assistenteProblem({
        error,
        finishReason: last?.role === "assistant" ? last.metadata?.finishReason : undefined,
        // A matching for the Planilha ends the reply on its tool call, like an offer.
        offered:
          last?.role === "assistant" &&
          (hasCard(last) || acceptedMatchings(last).length > 0 || acceptedReadings(last).length > 0),
      });
  // Only the newest card can be acted on; an older one it replaced is shown as such.
  const newestCard = messages.findLast((m) => m.role === "assistant" && hasCard(m));
  const newestCardId = newestCard?.id;
  const activeNames = templates?.map((t) => t.name) ?? [];

  // The Modelo a Planilha is matched against: the newest card's, unless the Operator turned it down.
  const active = (() => {
    if (!newestCard || decisions[newestCard.id] === "refused") return null;
    const offer = latestOffer(newestCard);
    const start = offer
      ? { templateId: offer.templateId, sharedValues: cardValues[newestCard.id] ?? offer.sharedValues }
      : savedProposals[newestCard.id];
    const modelo = start && templates?.find((t) => t.id === start.templateId);
    if (!start || !modelo) return null;
    return {
      cardId: newestCard.id,
      fromOffer: offer !== null,
      templateId: modelo.id,
      campos: modelo.variables.map((v) => v.name),
      sharedValues: filledValues(start.sharedValues),
    };
  })();
  const planilhaAnchorId = planilha ? messages.findLast(touchesPlanilha)?.id : undefined;
  const shownPlanilha =
    planilha &&
    planilhaAsEdited(
      planilha.read,
      messages.flatMap((m) => (m.role === "assistant" ? acceptedMatchings(m).map((a) => a.combinacao) : [])),
      planilha.corrections,
    );
  // A later turn carries the headers and the matching so far, never a row, so a chat correction can name a column.
  const laterPlanilha =
    shownPlanilha && active
      ? planilhaForTurn(shownPlanilha, active.templateId, active.campos, active.sharedValues, "later")
      : null;

  // The pasted list's readings: only from the replies after it was pasted.
  const coladaStart = colada ? messages.findIndex((m) => m.metadata?.colada === colada.id) : -1;
  const coladaMessages = coladaStart === -1 ? [] : messages.slice(coladaStart);
  const coladaAnchorId = colada
    ? coladaMessages.findLast((m) => m.role === "user" ? m.metadata?.colada === colada.id : acceptedReadings(m).length > 0)?.id
    : undefined;
  const shownColada =
    colada &&
    active &&
    coladaAsTable(
      colada.read,
      coladaMessages.flatMap((m) => (m.role === "assistant" ? acceptedReadings(m) : [])),
      colada.corrections,
      active.campos,
      { pending: busy },
    );
  // A later turn carries only the pasted lines the Operator's message names, so a correction re-reads just those.
  const coladaRead = colada?.read;
  const activeTemplateId = active?.templateId;
  const laterColada = useCallback(
    (text: string) => (coladaRead && activeTemplateId ? coladaForTurn(coladaRead, activeTemplateId, "later", text) : null),
    [coladaRead, activeTemplateId],
  );
  const shownList = shownPlanilha ?? (shownColada ? shownColada.planilha : null);

  const handleSend = useCallback(
    (text: string) => {
      const t = text.trim();
      if (!t || busy) return;
      clearError();
      planilhaForRequest.current = laterPlanilha;
      coladaForRequest.current = laterColada(t);
      void sendMessage({ text: t });
      setValue("");
    },
    [busy, clearError, laterColada, laterPlanilha, sendMessage],
  );

  function decide(messageId: string, decision: OfferOutcome) {
    setDecisions((current) => ({ ...current, [messageId]: decision }));
    reportOutcome(decision);
  }

  /** A handoff from a card carries the chat's Planilha when one is loaded for the same Modelo. */
  function withPlanilha(handoff: EnvioHandoff): EnvioHandoff {
    return shownList && active?.templateId === handoff.templateId ? { ...handoff, planilha: shownList } : handoff;
  }

  function correct(change: (current: PlanilhaCorrections) => PlanilhaCorrections) {
    setPlanilha((current) => current && { ...current, corrections: change(current.corrections) });
  }

  /**
   * Reads the Planilha here, with the existing parser, and matches what it can
   * with no model. Only a gap left over asks the model, with the headers and
   * masked sample rows; the rows never join the conversation.
   */
  async function attach(file: File) {
    if (!active || busy) return;
    setPlanilhaError(null);
    setReadingFile(true);
    try {
      const parsed = await parseSpreadsheetFile(file);
      if (!parsed.ok) {
        setPlanilhaError(parsed.error);
        return;
      }
      const read = readPlanilha(parsed.fileName, parsed.headers, parsed.rows, active.campos);
      setPlanilha({ read, corrections: NO_CORRECTIONS });
      // One Planilha at a time: a file replaces a pasted list.
      setColada(null);
      const count = `${parsed.totalRows} ${parsed.totalRows === 1 ? "Destinatário" : "Destinatários"}`;
      const text = `Anexei a Planilha ${parsed.fileName} (${count}).`;
      // Sample rows go only with this turn, and only when the existing matcher left a gap.
      const forModel = planilhaForTurn(read, active.templateId, active.campos, active.sharedValues, "attach");
      if (!forModel) {
        // Everything matched by name: no model call, the table shows right away.
        setMessages((current) => [
          ...current,
          { id: generateId(), role: "user", parts: [{ type: "text", text }], metadata: { planilha: parsed.fileName } },
        ]);
        return;
      }
      planilhaForRequest.current = forModel;
      clearError();
      void sendMessage({ text, metadata: { planilha: parsed.fileName } });
    } finally {
      setReadingFile(false);
    }
  }

  /**
   * Reads a pasted list here, with the existing parser. Text it reads
   * completely makes no model call; otherwise only the lines it could not
   * read go to the model, beside the messages. Returns the problem to show.
   */
  function paste(text: string): string | null {
    if (!active || busy) return "Peça o Modelo de mensagem primeiro.";
    const read = readPastedText(text, active.campos, active.sharedValues);
    if (!read.ok) return read.problema;
    const id = generateId();
    setColada({ id, read, corrections: NO_COLADA_CORRECTIONS });
    setPlanilha(null);
    setPasting(false);
    const lines = read.rows.length + read.linhas.length;
    const message = `Colei uma lista com ${lines} ${lines === 1 ? "linha" : "linhas"}.`;
    const forModel = coladaForTurn(read, active.templateId, "attach");
    if (!forModel) {
      // Every line read by the parser: no model call, the table shows right away.
      setMessages((current) => [
        ...current,
        { id: generateId(), role: "user", parts: [{ type: "text", text: message }], metadata: { colada: id } },
      ]);
      return null;
    }
    coladaForRequest.current = forModel;
    clearError();
    void sendMessage({ text: message, metadata: { colada: id } });
    return null;
  }

  function correctColada(change: (current: ColadaCorrections) => ColadaCorrections) {
    setColada((current) => current && { ...current, corrections: change(current.corrections) });
  }

  const empty = messages.length === 0;
  const toolAction = activeToolAction(messages.findLast((m) => m.role === "assistant"), busy);
  const orbState: OrbState =
    toolAction || status === "submitted"
      ? "thinking"
      : status === "streaming"
        ? "speaking"
        : value.trim().length > 0
          ? "listening"
          : "idle";

  return (
    <div className="flex h-full flex-col border bg-card text-card-foreground">
      <div className="relative min-h-0 flex-1">
          <div ref={scrollerRef} onScroll={onScroll} className="h-full overflow-y-auto">
            <div ref={contentRef} className="flex min-h-full flex-col p-4">
              {empty ? (
                <AssistenteWelcome state={orbState} suggestions={SUGGESTIONS} onPick={handleSend} />
              ) : (
                <div className="grid gap-6">
                  {messages.map((message) => {
                    const pastedTable =
                      message.id === coladaAnchorId && shownColada && active ? (
                        <PlanilhaCard
                          // A new reading asks the Operator to check the marked rows again.
                          key={`colada:${coladaMessages.filter((m) => acceptedReadings(m).length > 0).length}`}
                          planilha={shownColada.planilha}
                          campos={active.campos}
                          sharedValues={active.sharedValues}
                          locked={busy}
                          lidasPeloAssistente={shownColada.lidasPeloAssistente}
                          naoLidas={shownColada.naoLidas}
                          lendo={busy && coladaStart >= messages.length - 2}
                          onCellChange={(rowIndex, header, value) =>
                            correctColada((c) => editColadaCell(c, shownColada, rowIndex, header, value))
                          }
                          onPhoneColumnChange={(column) => correctColada((c) => ({ ...c, phoneColumn: column }))}
                          onCampoColumnChange={(campo, column) =>
                            correctColada((c) => ({ ...c, columnMapping: { ...c.columnMapping, [campo]: column } }))
                          }
                          onOpen={() => {
                            if (active.fromOffer) decide(active.cardId, "accepted");
                            openNewEnvioFrom(planilhaHandoff(active.templateId, active.sharedValues, shownColada.planilha));
                          }}
                        />
                      ) : null;
                    const table =
                      pastedTable ??
                      (message.id === planilhaAnchorId && shownPlanilha ? (
                        active ? (
                          <PlanilhaCard
                            planilha={shownPlanilha}
                            campos={active.campos}
                            sharedValues={active.sharedValues}
                            locked={busy}
                            onCellChange={(rowIndex, header, value) =>
                              correct((c) => ({
                                ...c,
                                cells: { ...c.cells, [rowIndex]: { ...c.cells[rowIndex], [header]: value } },
                              }))
                            }
                            onPhoneColumnChange={(column) => correct((c) => ({ ...c, phoneColumn: column }))}
                            onCampoColumnChange={(campo, column) =>
                              correct((c) => ({ ...c, columnMapping: { ...c.columnMapping, [campo]: column } }))
                            }
                            onOpen={() => {
                              if (active.fromOffer) decide(active.cardId, "accepted");
                              openNewEnvioFrom(planilhaHandoff(active.templateId, active.sharedValues, shownPlanilha));
                            }}
                          />
                        ) : (
                          <p className="text-sm text-muted-foreground">
                            A Planilha está guardada aqui. Peça o Modelo de mensagem do aviso para combinar as colunas.
                          </p>
                        )
                      ) : null);
                    if (message.role === "user") {
                      return (
                        <div key={message.id} className="grid gap-4">
                          <p className="ml-auto max-w-prose bg-primary/10 px-4 py-2 text-sm break-words whitespace-pre-wrap">
                            {textOf(message)}
                          </p>
                          {table}
                        </div>
                      );
                    }
                    const offer = latestOffer(message);
                    const proposta = offer ? null : latestProposal(message);
                    const modelo = offer ? templates?.find((t) => t.id === offer.templateId) : undefined;
                    const text = textOf(message);
                    return (
                      <div key={message.id} className="grid gap-3">
                        {text && !offer && !proposta && <p className="text-sm break-words whitespace-pre-wrap">{text}</p>}
                        {proposta && (
                          <ProposalCard
                            // A corrected proposal in the same reply starts its fields afresh.
                            key={`${message.id}:${JSON.stringify(proposta)}`}
                            proposta={proposta}
                            activeNames={activeNames}
                            decision={decisions[message.id] ?? null}
                            locked={busy}
                            superseded={message.id !== newestCardId && !decisions[message.id]}
                            onSaved={(template) => {
                              decide(message.id, "accepted");
                              onTemplateSaved(template);
                            }}
                            onReady={(handoff) => {
                              setSavedProposals((current) => ({ ...current, [message.id]: handoff }));
                              openNewEnvioFrom(withPlanilha(handoff));
                            }}
                            onRefuse={() => {
                              decide(message.id, "refused");
                              setValue("Esse Modelo novo não serve. O aviso precisa ");
                              setFocusComposer((n) => n + 1);
                            }}
                          />
                        )}
                        {offer &&
                          (modelo ? (
                            <OfferCard
                              // A corrected offer in the same reply starts its fields afresh.
                              key={`${message.id}:${offer.templateId}:${JSON.stringify(offer.sharedValues)}`}
                              offer={offer}
                              modelo={modelo}
                              decision={decisions[message.id] ?? null}
                              locked={busy}
                              superseded={message.id !== newestCardId && !decisions[message.id]}
                              onAccept={(handoff) => {
                                decide(message.id, "accepted");
                                openNewEnvioFrom(withPlanilha(handoff));
                              }}
                              onValuesChange={(values) =>
                                setCardValues((current) => ({ ...current, [message.id]: values }))
                              }
                              onRefuse={() => {
                                decide(message.id, "refused");
                                setValue("Não é esse Modelo. O aviso é sobre ");
                                setFocusComposer((n) => n + 1);
                              }}
                            />
                          ) : (
                            <p className="text-sm text-muted-foreground">
                              {templates === null
                                ? "Carregando o Modelo de mensagem…"
                                : "Esse Modelo de mensagem não está mais disponível. Peça outro."}
                            </p>
                          ))}
                        {table}
                      </div>
                    );
                  })}
                  <AssistenteTurnStatus state={orbState} label={toolAction} />
                  {problem && (
                    <div role="alert" className="grid justify-items-start gap-2">
                      <p className="text-sm text-muted-foreground">{problem.message}</p>
                      {problem.kind === "blocked" ? (
                        <Button type="button" size="sm" variant="outline" onClick={openNewEnvio}>
                          Abrir o Novo envio
                        </Button>
                      ) : (
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          onClick={() => {
                            clearError();
                            planilhaForRequest.current = laterPlanilha;
                            // A failed paste turn is read again from the start; a later one, by the message retried.
                            const retried = messages.findLast((m) => m.role === "user");
                            coladaForRequest.current =
                              colada && active && retried?.metadata?.colada === colada.id
                                ? coladaForTurn(colada.read, active.templateId, "attach")
                                : laterColada(retried ? textOf(retried) : "");
                            void regenerate();
                          }}
                        >
                          Tentar de novo
                        </Button>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>

          {!atEnd && (
            <Button
              variant="secondary"
              size="xs"
              onClick={goToEnd}
              className="absolute right-4 bottom-3 shadow-md"
            >
              <ArrowDown />
              Ver o mais recente
            </Button>
          )}
      </div>

      <form
        className="grid gap-2 border-t p-3"
        onSubmit={(e) => {
          e.preventDefault();
          handleSend(value);
        }}
      >
        <label htmlFor="assistente-pedido" className="sr-only">
          O que você precisa avisar?
        </label>
        <Textarea
          id="assistente-pedido"
          ref={textareaRef}
          rows={2}
          value={value}
          maxLength={ASSISTANT_LIMITS.maxMessageChars}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              handleSend(value);
            }
          }}
          placeholder="O que você precisa avisar?"
          className="max-h-40 min-h-16"
        />
        <input
          ref={fileRef}
          type="file"
          accept={SPREADSHEET_ACCEPT}
          className="sr-only"
          tabIndex={-1}
          aria-label="Planilha a anexar"
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = "";
            if (file) void attach(file);
          }}
        />
        <div className="flex items-center gap-2">
          <Button
            type="button"
            variant="outline"
            size="xs"
            onClick={() => fileRef.current?.click()}
            disabled={!active || busy || readingFile}
            aria-label="Anexar a Planilha"
            title={active ? "Anexar a Planilha (.xlsx, .xls ou .csv)" : "Peça o Modelo de mensagem primeiro"}
          >
            <Paperclip />
            Planilha
          </Button>
          <Button
            type="button"
            variant="outline"
            size="xs"
            onClick={() => setPasting(true)}
            disabled={!active || busy}
            aria-label="Colar a lista de Destinatários"
            title={active ? "Colar a lista de Destinatários" : "Peça o Modelo de mensagem primeiro"}
          >
            <ClipboardPaste />
            Colar lista
          </Button>
          {IS_DEMO && active && (
            <Button
              type="button"
              variant="outline"
              size="xs"
              onClick={() => void import("@/lib/demo/sample-planilha").then((demo) => attach(demo.samplePlanilha()))}
              disabled={busy || readingFile}
            >
              <Sheet />
              Planilha de exemplo
            </Button>
          )}
          {busy ? (
            <Button type="button" key="stop" size="xs" className="ml-auto" onClick={() => void stop()} aria-label="Parar a resposta">
              <Square />
              Parar
            </Button>
          ) : (
            <Button
              type="submit"
              key="send"
              size="xs"
              className="ml-auto"
              aria-label="Enviar pedido ao Assistente"
              disabled={value.trim().length === 0}
            >
              <SendHorizontal />
              Pedir
            </Button>
          )}
        </div>
        {planilhaError && (
          <p role="alert" className="text-xs text-destructive-ink">
            {planilhaError}
          </p>
        )}
        <p className="text-xs text-muted-foreground">
          {IS_DEMO ? DEMO_PRIVACY : PRIVACY}
        </p>
      </form>
      <ColarDialog open={pasting} onOpenChange={setPasting} onRead={paste} />
    </div>
  );
}
