"use client";

import { useContext, useEffect, useRef, useState } from "react";
import { HugeiconsIcon } from "@hugeicons/react";
import { Copy01Icon, Loading03Icon, RefreshIcon } from "@hugeicons/core-free-icons";
import { toast } from "@/components/feedback/toast";
import { SettingsRow, SettingsSection } from "@/components/settings-section";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import StatusMark from "@/components/react-bits/status-mark";
import { SuccessCheck } from "@/components/feedback/success-check";
import { ReleaseNumberDialog } from "@/components/release-number-dialog";
import { connectionMark, becameReady } from "@/lib/sender-number-feedback";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Field, FieldContent, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { LiveStateContext } from "@/components/app-shell/live-state";
import { useSenderNumber } from "@/hooks/use-sender-number";
import { formatPhoneForDisplay } from "@/lib/phone-validator";

const origins = { application: "Nosso sistema", adapter: "Serviço de conexão", whatsapp: "WhatsApp", input: "Confira os dados", unknown: "Causa ainda não confirmada" };

export function SenderNumberPanel({ enabled = true, onConnected, onReadyChange }: { enabled?: boolean; onConnected?: () => void; onReadyChange?: (ready: boolean, phone: string | null) => void }) {
  const live = useContext(LiveStateContext);
  const localSender = useSenderNumber(!live && enabled);
  const { view, busy, requestError, method, phone, setPhone, warmUp, setWarmUp, chooseMethod, begin, release, refresh, retrySeconds, pollingStopped } = live ? live.sender : localSender;
  const [copyFailed, setCopyFailed] = useState(false);
  const notified = useRef(false);
  const loaded = !!view;
  const isReady = view?.ready === true;
  // Adjust state during render: only set the flag on the not-ready -> ready transition; SuccessCheck's onDone clears it.
  const [previousReady, setPreviousReady] = useState<boolean | null>(null);
  const [celebrate, setCelebrate] = useState(false);
  if (loaded && previousReady !== isReady) {
    setPreviousReady(isReady);
    if (becameReady(previousReady, isReady)) setCelebrate(true);
  }
  useEffect(() => {
    if (view?.ready && !notified.current) { notified.current = true; onConnected?.(); }
    // Re-arm after a release, so pairing the next number notifies again.
    if (view && !view.ready && view.state === "disconnected") notified.current = false;
  }, [onConnected, view]);

  const ready = view?.ready === true && !requestError;
  const readyPhone = isReady ? view?.phone ?? null : null;
  useEffect(() => { if (loaded) onReadyChange?.(isReady, readyPhone); }, [loaded, isReady, readyPhone, onReadyChange]);
  const challenge = !requestError && view?.challenge?.kind === method ? view.challenge : null;
  const methods = view?.methods ?? [];
  const mark = connectionMark({ loaded: !!view, requestError: !!requestError, state: view?.state, ready, pairing: !!challenge || busy });
  const error = requestError ?? view?.failure?.message;
  const invalidPhone = view?.failure?.code === "invalid_phone";
  const unavailable = view?.failure && !view.failure.retryable && view.failure.origin !== "input";
  const generateLabel = retrySeconds > 0 ? `Aguarde ${retrySeconds}s` : challenge ? "Gerar novo" : method === "qr" ? "Gerar QR code" : "Gerar código";

  async function copy() {
    if (challenge?.kind !== "phone_code") return;
    try { await navigator.clipboard.writeText(challenge.code); setCopyFailed(false); toast.success("Código copiado"); }
    catch { setCopyFailed(true); }
  }

  return (
    <SettingsSection title="Conexão" description={!view ? "Verificando o WhatsApp da organização…" : ready ? "O WhatsApp da organização está pronto para enviar avisos." : "Conecte o WhatsApp da organização para enviar avisos."}>
      {error && <Alert variant="destructive" className="rounded-lg"><AlertTitle>{requestError ? "Não foi possível verificar" : origins[view!.failure!.origin]}</AlertTitle><AlertDescription><p>{error}</p>{view?.failure && <p className="break-all">Referência: {view.failure.reference}</p>}</AlertDescription></Alert>}
      {!view && !error && <div className="flex flex-col gap-1.5" aria-hidden="true">
        <Skeleton className="h-14 w-full rounded-lg" />
        <Skeleton className="h-14 w-full rounded-lg" />
      </div>}
      {view && <SettingsRow label="Situação" description={ready ? "Você pode criar ou continuar um Envio." : methods.length === 0 ? "Registre o número no Gerenciador do WhatsApp. Os Envios ficam parados até lá." : "Os Envios ficam parados até o número ser conectado."}>
        <div aria-live="polite" className="flex items-center sm:justify-end">
          {celebrate ? <SuccessCheck label="Número conectado" onDone={() => setCelebrate(false)} boxSize={20} fontSize={14} /> : <StatusMark status={mark.status} label={mark.label} size={16} fontSize={13} strike={false} />}
        </div>
      </SettingsRow>}
      {ready && view?.phone ? <>
        <SettingsRow label="Número" description="Os Destinatários recebem os avisos deste número.">
          <p className="text-sm tabular-nums sm:text-right">{formatPhoneForDisplay(view.phone)}</p>
        </SettingsRow>
        {methods.length > 0 && <SettingsRow label="Desconectar" description="Use para trocar de número ou tirar este aparelho do aplicativo.">
          <div className="flex sm:justify-end">
            <ReleaseNumberDialog phone={view.phone} busy={busy} onRelease={release} onReleased={unlinked => toast.success("Número desconectado", { description: unlinked ? "Conecte este ou outro número para voltar a enviar." : "Se o aparelho ainda aparecer em Aparelhos conectados no celular, remova-o por lá." })} />
          </div>
        </SettingsRow>}
      </> : view && methods.length > 0 && <div className="rounded-lg bg-muted/40 p-3 sm:p-4"><Tabs value={method} onValueChange={value => { if (value === "qr" || value === "phone_code") { setCopyFailed(false); chooseMethod(value); } }} className="gap-4">
        {methods.length > 1 && <TabsList aria-label="Como conectar o Número de envio" className="w-full">
          {methods.includes("qr") && <TabsTrigger value="qr" disabled={busy}>QR code</TabsTrigger>}
          {methods.includes("phone_code") && <TabsTrigger value="phone_code" disabled={busy} aria-label="Código de pareamento">Código</TabsTrigger>}
        </TabsList>}
        <TabsContent value={method} className="flex flex-col gap-4">
          {method === "phone_code" && (challenge ? <div className="flex items-center justify-between gap-2">
            <span className="text-sm text-muted-foreground">{phone}</span>
            <Button variant="ghost" size="sm" onClick={() => { chooseMethod("phone_code"); setCopyFailed(false); }}>Alterar número</Button>
          </div> : <FieldGroup><Field data-invalid={invalidPhone}>
            <FieldLabel htmlFor="sender-phone">Celular da organização</FieldLabel>
            <Input id="sender-phone" type="tel" autoComplete="tel" value={phone} onChange={event => { setPhone(event.target.value); chooseMethod("phone_code"); }} placeholder="+55 (11) 98765-4300" disabled={busy} aria-invalid={invalidPhone} />
            <FieldDescription>Informe o número com DDD.</FieldDescription>
          </Field></FieldGroup>)}
          <FieldGroup><Field orientation="horizontal">
            <Checkbox id="sender-warm-up" checked={warmUp} onCheckedChange={value => setWarmUp(value === true)} disabled={busy || !!challenge} />
            <FieldContent>
              <FieldLabel htmlFor="sender-warm-up">Este número é novo ou foi pouco usado em conversas reais?</FieldLabel>
              <FieldDescription>Se marcar, o número começa enviando menos avisos por dia e aumenta aos poucos nas duas primeiras semanas. Se este número já foi conectado antes, ele continua de onde parou.</FieldDescription>
            </FieldContent>
          </Field></FieldGroup>
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-medium">{method === "qr" ? "Leia com o WhatsApp" : challenge ? "Digite no WhatsApp" : "Receba um código de pareamento"}</h3>
            <Button variant={challenge ? "outline" : "default"} size="sm" onClick={() => void begin()} disabled={busy || retrySeconds > 0 || !!unavailable || !methods.includes(method)} aria-label={challenge ? method === "qr" ? "Gerar novo QR code" : "Gerar novo código de pareamento" : generateLabel}>
              <HugeiconsIcon icon={busy ? Loading03Icon : RefreshIcon} data-icon="inline-start" className={busy ? "animate-spin motion-reduce:animate-none" : undefined} />
              {busy ? "Preparando…" : generateLabel}
            </Button>
          </div>
          {busy ? <div role="status" className="flex min-h-32 items-center justify-center text-sm text-muted-foreground">Preparando a conexão…</div> : challenge?.kind === "qr" ? <>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={challenge.image} alt="QR code para conectar o Número de envio" className="mx-auto size-48 max-w-full rounded-lg" />
            <p className="text-sm text-muted-foreground">No WhatsApp, abra <span className="font-medium text-foreground">Aparelhos conectados → Conectar aparelho</span> e leia o QR code.</p>
          </> : challenge?.kind === "phone_code" ? <>
            <div className="flex items-center gap-2">
              <output aria-label="Código para digitar no WhatsApp" className="min-w-0 flex-1 select-all break-all rounded-lg border border-border bg-muted p-3 text-center font-mono text-2xl tracking-widest">{challenge.code}</output>
              <Button variant="outline" size="icon" onClick={() => void copy()} aria-label="Copiar código"><HugeiconsIcon icon={Copy01Icon} /></Button>
            </div>
            {copyFailed && <p role="alert" className="text-sm">Não foi possível copiar. Selecione o código acima.</p>}
            <p className="text-sm text-muted-foreground">No WhatsApp, abra <span className="font-medium text-foreground">Aparelhos conectados → Conectar aparelho → Conectar com número de telefone</span> e digite este código.</p>
          </> : !error && <p className="text-sm text-muted-foreground">{view.state === "awaiting" ? "Aguardando o código. Você pode verificar a conexão novamente." : method === "qr" ? "Gere o QR code e leia com o celular da organização." : "Gere o código e digite no WhatsApp desse celular."}</p>}
          <div className="flex items-center justify-between gap-2">
            <p role="status" className="text-xs text-muted-foreground">{challenge ? "Aguardando confirmação no WhatsApp." : "A conexão é verificada automaticamente."}</p>
            <Button variant="ghost" size="sm" onClick={() => void refresh()} disabled={busy}>Verificar</Button>
          </div>
          {pollingStopped && <Alert><AlertTitle>Conexão ainda não confirmada</AlertTitle><AlertDescription>Confira o WhatsApp. Se o código não funcionar, use Gerar novo.</AlertDescription></Alert>}
        </TabsContent>
      </Tabs></div>}
      {!view && error && <div className="px-1.5 pb-1.5"><Button variant="outline" onClick={() => void refresh()}>Verificar novamente</Button></div>}
    </SettingsSection>
  );
}
