"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { AlertTriangle } from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { Table, TableBody, TableCaption, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { deliveredSentence, deliverySummary, deliveryTone, isNotStarted, isPartialCompletion, messageReason, shortfallLine, TONE_INDICATOR_CLASS, envioControlError, failedEnvioNextStep, honestStatusDisplay, recipientPhoneDisplay, sharedValueEntries, startRefusalExplanation } from "@/lib/envio-tracking-view";

import { templateTitle } from "@/lib/template-view";
import { SendConfirm } from "@/components/envio/send-confirm";
import { Skeleton } from "@/components/ui/skeleton";
import StatusMark from "@/components/react-bits/status-mark";
import { MessageBubble } from "@/components/envio/message-bubble";
import { TemplateBody } from "@/components/envio/template-body";
import { MessagePreviewPager } from "@/components/envio/message-preview-pager";
import { templateImageSource } from "@/lib/template-image-view";
import { MessageStatus } from "@/components/envio/message-status";
import { UpdatedAgo } from "@/components/feedback/updated-ago";
import { toast } from "@/components/feedback/toast";
import { HoldToConfirm } from "@/components/envio/hold-to-confirm";
import { useShellLiveState } from "@/components/app-shell/live-state";
import { SuccessCheck } from "@/components/feedback/success-check";
import { justCompleted } from "@/lib/envio-transition";
import { campaignStatusDisplay } from "@/lib/status-display";
import type { CampaignStatusType } from "@/types/campaign";
import type { EnvioHandoff } from "@/types/envio";
import type { TrackingResponse } from "@/types/envio-tracking";

const CANCEL_CONSEQUENCE = "As mensagens que ainda estão na fila não serão enviadas. As que já foram enviadas continuam disponíveis no acompanhamento.";

export const TRACKING_POLL_MS = 3_000;
/** Bounded window after COMPLETED to catch late delivery/read receipts before stopping polls. */
export const RECEIPT_GRACE_WINDOW_MS = 60_000;

export function shouldContinueTrackingPoll(
  status: CampaignStatusType,
  completedAt: string | undefined,
  nowMs: number,
  completedObservedAtMs: number | null,
): boolean {
  if (status === "DRAFT" || status === "CANCELLED" || status === "FAILED") return false;
  if (status === "COMPLETED") {
    const parsedCompletedAt = completedAt ? Date.parse(completedAt) : Number.NaN;
    const completedSince = Number.isFinite(parsedCompletedAt)
      ? parsedCompletedAt
      : (completedObservedAtMs ?? nowMs);
    return nowMs - completedSince < RECEIPT_GRACE_WINDOW_MS;
  }
  return true;
}

type ControlAction = "start" | "pause" | "resume" | "cancel";

/** `startRefusal`: why the Confira step's start was refused, from the page's `motivo` query. */
export function EnvioTracking({ campaignId, startRefusal: initialRefusal = null }: { campaignId: string; startRefusal?: string | null }): React.ReactElement {
  const [snapshot, setSnapshot] = useState<TrackingResponse | null>(null);
  const [page, setPage] = useState(1);
  const [refresh, setRefresh] = useState(0);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);
  const [celebration, setCelebration] = useState<string | null>(null);
  const previousStatus = useRef<CampaignStatusType | undefined>(undefined);
  const completedObservedAt = useRef<number | null>(null);
  const [busy, setBusy] = useState(false);
  const { openNewEnvioFrom, notifyCampaignChange } = useShellLiveState();
  const router = useRouter();
  const [startRefusal, setStartRefusal] = useState<string | null>(initialRefusal);

  useEffect(() => {
    previousStatus.current = undefined;
    completedObservedAt.current = null;
  }, [campaignId]);

  useEffect(() => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let inFlight = false;
    let stopped = false;

    const clearTimer = () => {
      if (timer !== undefined) {
        clearTimeout(timer);
        timer = undefined;
      }
    };

    const scheduleNext = () => {
      clearTimer();
      if (controller.signal.aborted || stopped || inFlight || document.hidden) return;
      timer = setTimeout(() => {
        timer = undefined;
        void load();
      }, TRACKING_POLL_MS);
    };

    async function load(): Promise<void> {
      if (inFlight || controller.signal.aborted) return;
      clearTimer();
      inFlight = true;
      try {
        const response = await fetch(`/api/campaigns/${campaignId}?includeMessages=true&messagePage=${page}&messageLimit=50`, { signal: controller.signal, cache: "no-store" });
        if (!response.ok) throw new Error("tracking request failed");
        const data: TrackingResponse = await response.json();
        if (!data.success) throw new Error("tracking request failed");
        if (controller.signal.aborted) return;
        const nowMs = Date.now();
        if (justCompleted(previousStatus.current, data.data.status)) setCelebration("Envio concluído");
        previousStatus.current = data.data.status;
        if (data.data.status === "COMPLETED") {
          if (completedObservedAt.current === null) completedObservedAt.current = nowMs;
        } else {
          completedObservedAt.current = null;
        }
        stopped = !shouldContinueTrackingPoll(
          data.data.status,
          data.data.completedAt,
          nowMs,
          completedObservedAt.current,
        );
        setSnapshot(data);
        setLastUpdated(new Date(nowMs));
        setLoadError(null);
      } catch {
        if (controller.signal.aborted) return;
        setLoadError("Não foi possível atualizar o acompanhamento. Tentaremos novamente em alguns segundos.");
      } finally {
        inFlight = false;
        scheduleNext();
      }
    }

    const onVisibilityChange = () => {
      if (document.hidden) {
        clearTimer();
        return;
      }
      if (!stopped) {
        void load();
      }
    };

    void load();
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      controller.abort();
      clearTimer();
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [campaignId, page, refresh]);

  async function control(action: ControlAction): Promise<void> {
    if (busy) return;
    setBusy(true);
    try {
      const response = await fetch(`/api/campaigns/${campaignId}/${action}`, { method: "POST" });
      const data: { success: boolean; code?: string } = await response.json();
      if (!response.ok || !data.success) {
        // A refused start is explained on the page, where it stays until the Envio starts.
        if (action === "start") setStartRefusal(data.code ?? "unknown");
        else toast.error(envioControlError(data.code));
        return;
      }
      if (action === "start") { setStartRefusal(null); setCelebration("Envio iniciado"); toast.success("Envio iniciado"); }
      if (action === "cancel") toast.success("Envio cancelado");
    } catch {
      toast.error(envioControlError());
    } finally {
      setBusy(false);
      setRefresh((value) => value + 1);
      void notifyCampaignChange();
    }
  }

  // A Rascunho goes away for good; the Operator lands back on the Envios list.
  async function discard(): Promise<void> {
    if (busy) return;
    setBusy(true);
    try {
      const response = await fetch(`/api/campaigns/${campaignId}`, { method: "DELETE" });
      const data: { success: boolean } = await response.json();
      if (!response.ok || !data.success) {
        toast.error(envioControlError());
        setBusy(false);
        return;
      }
      toast.success("Rascunho descartado");
      void notifyCampaignChange();
      router.push("/campaigns");
    } catch {
      toast.error(envioControlError());
      setBusy(false);
    }
  }

  // Reopens the Rascunho's Destinatários at Confira, in Novo envio.
  async function backToConfira(): Promise<void> {
    if (busy) return;
    setBusy(true);
    try {
      const response = await fetch(`/api/campaigns/${campaignId}/confira`, { cache: "no-store" });
      const data: { success: boolean; data?: { name: string; handoff: EnvioHandoff } } = await response.json();
      if (!response.ok || !data.success || !data.data) {
        toast.error(envioControlError());
        return;
      }
      openNewEnvioFrom({ ...data.data.handoff, name: data.data.name });
    } catch {
      toast.error(envioControlError());
    } finally {
      setBusy(false);
    }
  }

  // Opens Novo envio on the same Modelo and Mesmo valor para todos; the Planilha is never kept, so the Operator uploads it again.
  function novoEnvioComEsteModelo(): void {
    if (!envio?.template) return;
    const shared = Object.fromEntries(sharedValueEntries(envio.sharedValues).map(({ campo, value }) => [campo, value]));
    openNewEnvioFrom({ templateId: envio.template.id, sharedValues: shared });
  }

  const envio = snapshot?.data;
  const currentPageLoaded = snapshot?.pagination.page === page;
  const templateImage = envio?.template ? templateImageSource(envio.template) : null;
  const sharedValues = sharedValueEntries(envio?.sharedValues);
  const status = envio ? honestStatusDisplay(envio.status, envio.messageStats, campaignStatusDisplay(envio.status)) : null;
  const summary = envio ? deliverySummary(envio.messageStats, envio.status) : null;
  const notStarted = envio ? isNotStarted(envio.status) : false;
  const tone = envio && summary ? deliveryTone(envio.status, summary) : "progress";
  const shortfall = envio && summary && isPartialCompletion(envio.status, summary) ? shortfallLine(summary) : null;
  const queued = envio ? (envio.messageStats.PENDING ?? 0) + (envio.messageStats.QUEUED ?? 0) : 0;
  // A Falhou Envio offers Tentar novamente only for what a retry can still send.
  const failedStep = envio?.status === "FAILED" && envio.failures ? failedEnvioNextStep({ ...envio.failures, queued }) : null;
  const remaining = envio?.status === "FAILED" ? (failedStep?.retryCount ?? 0) : queued;
  const canStartNovoEnvio = !!envio?.template && (envio.status === "COMPLETED" || envio.status === "CANCELLED" || envio.status === "FAILED");
  const finishedWithQueue = envio?.status === "COMPLETED" && (summary?.queued ?? 0) > 0;
  const refusal = envio?.status === "DRAFT" ? startRefusalExplanation(startRefusal) : null;
  const modelo = envio?.template ? templateTitle(envio.template.name) : null;

  return (
    <div className="flex flex-col gap-6 p-4 md:p-0">
      <Button asChild variant="outline" className="h-11 self-start md:h-10"><Link href="/campaigns">Voltar aos Envios</Link></Button>
      <div className="flex flex-col gap-2">
        <h1 className="text-2xl font-semibold">{envio?.name ?? "Acompanhamento"}</h1>
        <p className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">Acompanhamento atualizado automaticamente. <UpdatedAgo at={lastUpdated} /></p>
      </div>
      {loadError && <Alert variant="destructive"><AlertDescription>{loadError}</AlertDescription></Alert>}
      {!envio && !loadError && <TrackingSkeleton />}
      {snapshot && envio && status && summary && <>
        <Card>
          <CardHeader>
            <div className="flex flex-wrap items-center justify-between gap-3"><CardTitle role="heading" aria-level={2}>Entrega das mensagens</CardTitle><div className="flex items-center gap-3"><StatusMark status={status.status} label={status.label} size={18} />{celebration && <SuccessCheck key={celebration} label={celebration} onDone={() => setCelebration(null)} />}</div></div>
            {/* One announcement per change of status or count; the visible summary below stays silent. */}
            <p aria-live="polite" aria-atomic="true" className="sr-only">{`Situação do envio: ${status.label}. ${notStarted ? "Ainda não enviado" : deliveredSentence(summary)}.`}</p>
            {/* The answer to "did it arrive?", counted from the Mensagens themselves so it agrees with the table. */}
            <div className="flex flex-col gap-2 pt-2">
              {notStarted ? (
                <>
                  <p className="text-3xl leading-tight font-semibold">Ainda não enviado</p>
                  <p className="text-sm text-muted-foreground tabular-nums">{summary.expected === 1 ? "1 destinatário" : `${summary.expected} destinatários`}</p>
                </>
              ) : (
                <>
                  <p className="flex flex-wrap items-baseline gap-x-2 text-3xl leading-tight font-semibold tabular-nums">
                    <span>{summary.delivered}</span><span className="text-lg leading-snug font-normal text-muted-foreground">de {summary.expected} {summary.expected === 1 ? "mensagem entregue" : "mensagens entregues"}</span>
                  </p>
                  <Progress value={summary.percent} aria-label={`Mensagens entregues: ${summary.percent}%`} indicatorClassName={TONE_INDICATOR_CLASS[tone]} />
                  {summary.statusLine && <p className="text-sm tabular-nums">{summary.statusLine}</p>}
                  {shortfall && <p className="text-sm font-medium text-warning-ink">Concluída, mas {shortfall}.</p>}
                </>
              )}
            </div>
            <CardDescription className="pt-2">Modelo de mensagem: {modelo ?? "Modelo indisponível"}</CardDescription>
            {envio?.preparedByAssistant && (
              <p className="text-sm text-muted-foreground">Preparado com o Assistente. Nada da conversa foi guardado.</p>
            )}
            {sharedValues.length > 0 && (
              <div className="text-sm text-muted-foreground">
                <p>Mesmo valor para todos:</p>
                <dl className="mt-1 flex flex-wrap gap-x-4 gap-y-1">
                  {sharedValues.map(({ campo, value }) => (
                    <div key={campo} className="flex gap-1">
                      <dt>Campo <span className="font-mono">{campo}</span>:</dt>
                      <dd className="font-medium text-foreground">{value}</dd>
                    </div>
                  ))}
                </dl>
              </div>
            )}
            {/* Actions sit above the message, so its length never pushes them out of view. */}
            <div className="flex flex-wrap gap-2 pt-2 empty:hidden">
              {(envio.status === "DRAFT" || envio.status === "FAILED") && remaining > 0 && (
                <SendConfirm templateTitle={modelo ?? "indisponível"} count={remaining} sample={envio.previews[0] ?? null} remainingToday={envio.remainingToday ?? null}
                  label={envio.status === "FAILED" ? "Tentar novamente" : undefined} busy={busy} disabled={!!loadError} onConfirm={() => void control("start")} />
              )}
              {canStartNovoEnvio && (
                <Button className="h-11 md:h-10" variant={failedStep && !failedStep.canRetry ? "default" : "outline"} onClick={novoEnvioComEsteModelo}>Novo envio com este Modelo</Button>
              )}
              {envio.status === "DRAFT" && <>
                <Button className="h-11 md:h-10" disabled={busy} variant="outline" onClick={() => void backToConfira()}>Voltar ao Confira</Button>
                <HoldToConfirm trigger="Descartar rascunho" triggerVariant="destructive" triggerSize="default" holdLabel="Segure para descartar" disabled={busy}
                  consequence="O rascunho e a lista de destinatários dele serão apagados. Nenhuma mensagem foi enviada." onConfirm={() => void discard()} />
              </>}
              {(envio.status === "RUNNING" || envio.status === "PENDING") && <>
                <Button className="h-11 md:h-10" disabled={busy} variant="outline" onClick={() => void control("pause")}>Pausar</Button>
                <HoldToConfirm trigger="Cancelar envio" triggerVariant="destructive" triggerSize="default" holdLabel="Segure para cancelar" disabled={busy}
                  consequence={CANCEL_CONSEQUENCE} onConfirm={() => void control("cancel")} />
              </>}
              {envio.status === "PAUSED" && <>
                <Button className="h-11 md:h-10" disabled={busy} onClick={() => void control("resume")}>Continuar</Button>
                <HoldToConfirm trigger="Cancelar envio" triggerVariant="destructive" triggerSize="default" holdLabel="Segure para cancelar" disabled={busy}
                  consequence={CANCEL_CONSEQUENCE} onConfirm={() => void control("cancel")} />
              </>}
            </div>
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            {failedStep && (
              <Alert className="border-amber-300 bg-amber-50 dark:border-amber-800 dark:bg-amber-950">
                <AlertTriangle className="h-4 w-4 text-amber-700 dark:text-amber-400" />
                <AlertTitle className="text-amber-950 dark:text-amber-100">{failedStep.title}</AlertTitle>
                <AlertDescription className="text-amber-900 dark:text-amber-200"><p>{failedStep.body}</p></AlertDescription>
              </Alert>
            )}
            {refusal && (
              <Alert className="border-amber-300 bg-amber-50 dark:border-amber-800 dark:bg-amber-950">
                <AlertTriangle className="h-4 w-4 text-amber-700 dark:text-amber-400" />
                <AlertTitle className="text-amber-950 dark:text-amber-100">{refusal.title}</AlertTitle>
                <AlertDescription className="text-amber-900 dark:text-amber-200">
                  <p>{refusal.body}</p>
                  {refusal.action && <Link href={refusal.action.href} className="inline-flex min-h-11 items-center font-medium underline underline-offset-2">{refusal.action.label}</Link>}
                </AlertDescription>
              </Alert>
            )}
            <p className="text-sm text-muted-foreground">Algumas pessoas desativam a confirmação de leitura.</p>
            {envio.status === "COMPLETED" && !finishedWithQueue && <p className="text-sm text-muted-foreground">O envio terminou. As confirmações de entrega e leitura podem chegar depois.</p>}
            {finishedWithQueue && <p className="text-sm text-muted-foreground">{summary.queued === 1 ? "1 mensagem ainda está Na fila" : `${summary.queued} mensagens ainda estão Na fila`}: o envio só termina quando todas saírem. As confirmações de entrega e leitura podem chegar depois.</p>}
            {envio.status === "PAUSED" && <p className="text-sm text-muted-foreground">O envio está pausado. Se o <Link href="/sender-number" className="inline-flex min-h-11 items-center font-medium text-foreground underline underline-offset-2">Número de envio</Link> se desconectou, conecte-o de novo antes de clicar em Continuar: as mensagens que faltam serão enviadas.</p>}
            {envio.status === "CANCELLED" &&<p className="text-sm text-muted-foreground">O envio foi cancelado. As mensagens que ainda estavam na fila não serão enviadas.</p>}
            {envio.previews.length > 0
              ? <MessagePreviewPager previews={envio.previews.map((preview) => ({ ...preview, phone: recipientPhoneDisplay(preview.phone) }))} image={templateImage} optOut={envio.optOut} />
              : envio.template && (
                // Without stored messages, show the Modelo as a Modelo: its Campos were filled per Destinatário.
                <section aria-labelledby="modelo-usado" className="flex w-full max-w-sm flex-col gap-2">
                  <h3 id="modelo-usado" className="text-sm font-medium">Modelo de mensagem usado</h3>
                  <MessageBubble image={templateImage}><TemplateBody body={envio.template.body} preview /></MessageBubble>
                  <p className="text-xs text-muted-foreground">Cada Destinatário recebe este texto com os Campos preenchidos pelos dados da Planilha.</p>
                </section>
              )}
          </CardContent>
        </Card>
        <Card>
          <CardHeader><CardTitle role="heading" aria-level={2}>Destinatários</CardTitle><CardDescription>Situação de cada mensagem deste envio.</CardDescription></CardHeader>
          <CardContent className="flex flex-col gap-4">
            <Table aria-busy={!currentPageLoaded}>
              <TableCaption>Destinatários do envio</TableCaption>
              <TableHeader><TableRow><TableHead>Destinatário</TableHead><TableHead>Número</TableHead><TableHead>Mensagem</TableHead><TableHead>Motivo</TableHead></TableRow></TableHeader>
              <TableBody>
                {currentPageLoaded && envio.messages.map((message) => <TableRow key={message.id}>
                  <TableCell>{message.name || "Nome não informado"}</TableCell><TableCell className="whitespace-nowrap tabular-nums">{recipientPhoneDisplay(message.phone)}</TableCell>
                  <TableCell><MessageStatus status={message.status} envioStatus={envio.status} /></TableCell>
                  <TableCell>{messageReason(message, envio.status)}</TableCell>
                </TableRow>)}
                {!currentPageLoaded && <RowSkeletons rows={8} />}
              </TableBody>
            </Table>
            {snapshot.pagination.totalPages > 1 && <div className="flex flex-wrap items-center gap-3">
              <Button className="h-11 md:h-10" variant="outline" disabled={page <= 1} onClick={() => setPage((value) => value - 1)}>Anterior</Button>
              <span>Página {page} de {snapshot.pagination.totalPages}</span>
              <Button className="h-11 md:h-10" variant="outline" disabled={page >= snapshot.pagination.totalPages} onClick={() => setPage((value) => value + 1)}>Próxima</Button>
            </div>}
          </CardContent>
        </Card>
      </>}
    </div>
  );
}

function RowSkeletons({ rows }: { rows: number }): React.ReactElement {
  return <>{Array.from({ length: rows }, (_, i) => <TableRow key={i}>
    <TableCell><Skeleton className="h-4 w-32" /></TableCell><TableCell><Skeleton className="h-4 w-28" /></TableCell>
    <TableCell><Skeleton className="h-4 w-24" /></TableCell><TableCell><Skeleton className="h-4 w-8" /></TableCell>
  </TableRow>)}</>;
}

// Same cards, same heights as the loaded page, so nothing jumps when data arrives.
export function TrackingSkeleton(): React.ReactElement {
  return <div role="status" aria-label="Carregando envio" className="flex flex-col gap-6">
    <Card>
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-3"><Skeleton className="h-6 w-48" /><Skeleton className="h-5 w-28" /></div>
        <Skeleton className="h-4 w-64" />
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <Skeleton className="h-5 w-72" /><Skeleton className="h-2 w-full" /><Skeleton className="h-5 w-full max-w-xl" /><Skeleton className="h-9 w-24" />
      </CardContent>
    </Card>
    <Card>
      <CardHeader><Skeleton className="h-6 w-32" /><Skeleton className="h-4 w-56" /></CardHeader>
      <CardContent>
        <Table><TableHeader><TableRow><TableHead>Destinatário</TableHead><TableHead>Número</TableHead><TableHead>Mensagem</TableHead><TableHead>Motivo</TableHead></TableRow></TableHeader>
          <TableBody><RowSkeletons rows={8} /></TableBody></Table>
      </CardContent>
    </Card>
  </div>;
}
