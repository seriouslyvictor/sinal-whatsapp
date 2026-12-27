"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AlertCircle, AlertTriangle, Loader2 } from "lucide-react";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { MessagePreviewPager } from "@/components/envio/message-preview-pager";
import { SendConfirm } from "@/components/envio/send-confirm";
import { toast } from "@/components/feedback/toast";
import { describeEnvioDuration, type Pacing } from "@/lib/pacing";
import {
  confiraPreviews,
  nameColumnOf,
  remainingAfterSend,
  rowName,
  saveBlocker,
  spreadsheetLine,
  summarizePreparation,
} from "@/lib/envio-wizard-view";
import type { ImageSource } from "@/lib/template-image-view";
import { envioPagePath, sendEnvio } from "@/lib/envio-send";
import type {
  OptOutPreview,
  PrepareResponse,
  SendPreparation,
  SendPreparationInput,
} from "@/types/envio";
import type { SenderNumberView } from "@/types/sender-number";

interface StepConfiraProps {
  input: SendPreparationInput;
  /** The Planilha's column titles, to find the Destinatário's name on each row. */
  planilhaHeaders: string[];
  /** The Modelo's image, shown above each message; null when it has none. */
  image: ImageSource | null;
  /** The Modelo's display title, restated when the Operator confirms. */
  templateTitle: string;
  name: string;
  /** Opened from an Assistente handoff: the Envio records it. */
  preparedByAssistant: boolean;
  /** Opened from a Rascunho: sending replaces it. */
  replacesDraftId?: string;
  /** True while the Envio is being created and started: the wizard must not close then. */
  onSendingChange: (sending: boolean) => void;
  onSent: () => void;
  onBack: () => void;
}

/** Whether the Número de envio can send right now: null while unknown, so nothing is claimed. */
function useNumberConnected(): boolean | null {
  const [connected, setConnected] = useState<boolean | null>(null);
  useEffect(() => {
    let cancelled = false;
    async function check(): Promise<void> {
      try {
        const response = await fetch("/api/sender-number", { cache: "no-store" });
        if (!response.ok) return;
        const view = (await response.json()) as SenderNumberView;
        if (cancelled) return;
        setConnected(view.ready ? true : view.state === "unknown" ? null : false);
      } catch {
        // Unknown stays unknown: the start gate on the server still has the final say.
      }
    }
    void check();
    // The Operator may connect the number in another tab and come back.
    const recheck = (): void => { if (!document.hidden) void check(); };
    document.addEventListener("visibilitychange", recheck);
    window.addEventListener("focus", recheck);
    return () => {
      cancelled = true;
      document.removeEventListener("visibilitychange", recheck);
      window.removeEventListener("focus", recheck);
    };
  }, []);
  return connected;
}

export function StepConfira({
  input,
  planilhaHeaders,
  image,
  templateTitle,
  name,
  preparedByAssistant,
  replacesDraftId,
  onSendingChange,
  onSent,
  onBack,
}: StepConfiraProps): React.ReactElement {
  const router = useRouter();
  const [preparation, setPreparation] = useState<SendPreparation | null>(null);
  const [optOut, setOptOut] = useState<OptOutPreview | null>(null);
  const [pacing, setPacing] = useState<Pacing | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  const numberConnected = useNumberConnected();
  const nameColumn = nameColumnOf(planilhaHeaders);

  useEffect(() => {
    let cancelled = false;
    async function prepare(): Promise<void> {
      try {
        const response = await fetch("/api/campaigns/prepare", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(input),
        });
        const data = (await response.json()) as PrepareResponse;
        if (cancelled) return;
        if (data.success) {
          setPreparation(data.data);
          setOptOut(data.data.optOut);
          setPacing(data.data.pacing);
        }
        else setLoadError(data.error);
      } catch {
        if (!cancelled) setLoadError("Não foi possível conferir a planilha. Tente de novo.");
      }
    }
    void prepare();
    return () => {
      cancelled = true;
    };
  }, [input]);

  const previews = useMemo(
    () => (preparation ? confiraPreviews(preparation.previews, input.rows, nameColumn) : []),
    [preparation, input.rows, nameColumn],
  );

  function setBusy(busy: boolean): void {
    setSending(busy);
    onSendingChange(busy);
  }

  // Saves the Envio, then starts it (lib/envio-send.ts).
  async function send(): Promise<void> {
    setBusy(true);
    setSendError(null);
    const outcome = await sendEnvio({ ...input, name: name.trim(), preparedByAssistant, ...(replacesDraftId && { replacesDraftId }) }, (url, init) => fetch(url, init));
    if (!outcome.saved) {
      setSendError(outcome.error);
      if (outcome.preparation) setPreparation(outcome.preparation);
      setBusy(false);
      return;
    }
    if (!outcome.refusal) toast.success("Envio iniciado");
    onSent();
    router.push(envioPagePath(outcome.id, outcome.refusal));
  }

  if (loadError) {
    return (
      <div className="space-y-6">
        <Alert variant="destructive">
          <AlertCircle className="h-4 w-4" />
          <AlertDescription>{loadError}</AlertDescription>
        </Alert>
        <div className="flex justify-end">
          <Button type="button" variant="outline" onClick={onBack}>
            Voltar
          </Button>
        </div>
      </div>
    );
  }

  if (!preparation) {
    return (
      <p role="status" className="flex items-center justify-center gap-2 py-10 text-sm text-neutral-600 dark:text-neutral-400">
        <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> Conferindo a planilha...
      </p>
    );
  }

  const { counts, problems, sendingCap } = preparation;
  const blocker = saveBlocker(preparation);
  const duration = pacing ? describeEnvioDuration(pacing, counts.ready) : null;

  return (
    <div className="space-y-6">
      <div className="space-y-3">
        <p className="text-lg font-medium">{summarizePreparation(counts)}</p>
        <dl className="grid grid-cols-[1fr_auto] gap-x-4 gap-y-1 text-sm tabular-nums">
          <dt>Destinatários neste envio</dt>
          <dd className="text-right font-medium">{counts.ready}</dd>
          <dt>Limite de envio restante hoje</dt>
          <dd className="text-right font-medium">{sendingCap.remainingToday}</dd>
          <dt>Restam depois deste envio</dt>
          <dd className="text-right font-medium">{remainingAfterSend(sendingCap.remainingToday, counts.ready)}</dd>
        </dl>
        <p className="text-xs text-neutral-600 dark:text-neutral-400">
          Cada envio pode ter até {sendingCap.perCampaign} Destinatários.
          {duration && ` ${duration}`}
        </p>
      </div>

      {numberConnected === false && (
        <Alert className="border-amber-300 bg-amber-50 dark:border-amber-800 dark:bg-amber-950">
          <AlertTriangle className="h-4 w-4 text-amber-700 dark:text-amber-400" />
          <AlertTitle className="text-amber-950 dark:text-amber-100">O Número de envio está Desconectado</AlertTitle>
          <AlertDescription className="text-amber-900 dark:text-amber-200">
            <p>
              Se você enviar agora, nenhuma mensagem sai: o envio fica salvo como Rascunho até o número ser conectado.
            </p>
            <Link href="/sender-number" target="_blank" rel="noopener" className="font-medium underline underline-offset-2">
              Conectar o Número de envio (abre em outra aba)
            </Link>
          </AlertDescription>
        </Alert>
      )}

      {problems.length > 0 && (
        <section className="space-y-2" aria-labelledby="confira-problemas">
          <h3 id="confira-problemas" className="text-sm font-medium">
            {problems.length === 1 ? "1 linha com problema (não será enviada)" : `${problems.length} linhas com problema (não serão enviadas)`}
          </h3>
          <ul className="max-h-56 space-y-2 overflow-y-auto">
            {problems.map((problem) => {
              const person = rowName(input.rows, problem.rowIndex, nameColumn);
              return (
                <li
                  key={`${problem.rowIndex}-${problem.reason}`}
                  className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm dark:border-red-900 dark:bg-red-950/40"
                >
                  <p className="text-red-800 dark:text-red-300">{problem.message}</p>
                  <p className="mt-0.5 text-xs text-neutral-700 dark:text-neutral-300">
                    {person ? `${person} · ` : ""}Linha {spreadsheetLine(problem.rowIndex)}
                    {problem.rawPhone ? ` · telefone ${problem.rawPhone}` : " · sem telefone"}
                  </p>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {blocker && (
        <Alert variant="destructive">
          <AlertCircle className="h-4 w-4" />
          <AlertDescription>{blocker}</AlertDescription>
        </Alert>
      )}

      <MessagePreviewPager previews={previews} image={image} optOut={optOut} />

      {sendError && (
        <Alert variant="destructive">
          <AlertCircle className="h-4 w-4" />
          <AlertDescription>{sendError}</AlertDescription>
        </Alert>
      )}

      <div className="flex flex-col-reverse justify-end gap-3 sm:flex-row">
        <Button type="button" variant="outline" onClick={onBack} disabled={sending}>
          Voltar
        </Button>
        <SendConfirm
          templateTitle={templateTitle}
          count={counts.ready}
          sample={previews[0] ?? null}
          remainingToday={sendingCap.remainingToday}
          busy={sending}
          disabled={blocker !== null}
          onConfirm={() => void send()}
        />
      </div>
    </div>
  );
}
