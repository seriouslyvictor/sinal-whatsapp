"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useVisibilityPoll } from "@/hooks/use-visibility-poll";
import type { ConnectionFailure, PairingMethod, SenderNumberView } from "@/types/sender-number";

export const SENDER_FAST_POLL_MS = 3_000;
export const SENDER_STEADY_POLL_MS = 60_000;

/** One serialized observer; generation/epoch guards prevent stale UI updates. */
export function useSenderNumber(enabled = true) {
  const [view, setView] = useState<SenderNumberView | null>(null);
  const [busy, setBusy] = useState(false);
  const [requestError, setRequestError] = useState<string | null>(null);
  const [method, setMethod] = useState<PairingMethod>("qr");
  const [phone, setPhone] = useState("");
  const [warmUp, setWarmUp] = useState(true);
  const [clock, setClock] = useState(Date.now);
  const [pollingStopped, setPollingStopped] = useState(false);
  const epoch = useRef(0);
  const generation = useRef<number | null>(null);
  const request = useRef<AbortController | null>(null);
  const generating = useRef(false);
  const pollCount = useRef(0);
  const stopped = useRef(false);
  const operationFailure = useRef<ConnectionFailure | null>(null);

  const cancel = useCallback(() => { epoch.current++; request.current?.abort(); request.current = null; }, []);

  const refresh = useCallback(async (manual = true) => {
    if (stopped.current && !manual) return;
    if (manual) { stopped.current = false; pollCount.current = 0; setPollingStopped(false); }
    if (generating.current || request.current) return;
    const version = epoch.current;
    const controller = new AbortController();
    request.current = controller;
    try {
      const query = generation.current === null ? "" : `?generation=${generation.current}`;
      const response = await fetch(`/api/sender-number${query}`, { cache: "no-store", signal: AbortSignal.any([controller.signal, AbortSignal.timeout(15_000)]) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error ?? "Não conseguimos verificar o Número de envio.");
      if (version !== epoch.current) return;
      setView({ ...data, failure: data.ready ? null : operationFailure.current ?? data.failure });
      setRequestError(null);
      if (data.ready) { generation.current = null; operationFailure.current = null; stopped.current = false; setPollingStopped(false); }
      else if (generation.current !== null && ++pollCount.current >= 40) { stopped.current = true; setPollingStopped(true); }
    } catch (error) {
      if (!controller.signal.aborted && version === epoch.current) {
        setRequestError(navigator.onLine ? (error instanceof Error ? error.message : "Não conseguimos verificar a conexão agora.") : "Este aparelho está sem acesso à internet. Verifique a conexão e tente novamente.");
        if (++pollCount.current >= 40) { stopped.current = true; setPollingStopped(true); }
      }
    } finally { if (request.current === controller) request.current = null; }
  }, []);

  const pollIntervalMs = view?.ready === true && !requestError ? SENDER_STEADY_POLL_MS : SENDER_FAST_POLL_MS;

  useVisibilityPoll(() => refresh(false), pollIntervalMs, {
    enabled,
    onResume: () => refresh(),
    resumeOnOnline: true,
    onCleanup: cancel,
  });

  useEffect(() => {
    if (!enabled || !view?.retryAt) return;
    const timer = setInterval(() => setClock(Date.now()), 1_000);
    return () => clearInterval(timer);
  }, [enabled, view?.retryAt]);

  function chooseMethod(next: PairingMethod) {
    if (generating.current) return;
    cancel(); generation.current = null; pollCount.current = 0; stopped.current = false; operationFailure.current = null;
    setMethod(next); setRequestError(null); setPollingStopped(false);
    setView(previous => previous ? { ...previous, challenge: null, failure: null } : null);
  }

  async function begin() {
    if (generating.current) return;
    cancel(); generating.current = true; setBusy(true); setRequestError(null);
    generation.current = null;
    operationFailure.current = null; stopped.current = false;
    setView(previous => previous ? { ...previous, challenge: null, failure: null } : null);
    const version = epoch.current;
    const controller = new AbortController(); request.current = controller;
    try {
      const response = await fetch("/api/sender-number", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ method, phone: method === "phone_code" ? phone : undefined, requestId: crypto.randomUUID(), warmUp }), signal: AbortSignal.any([controller.signal, AbortSignal.timeout(50_000)]) });
      const data = await response.json();
      if (!response.ok && !data.failure) throw new Error(data.error ?? "Não foi possível iniciar a conexão.");
      if (version !== epoch.current) return;
      operationFailure.current = data.failure;
      setView(data); setClock(Date.now()); setPollingStopped(false); pollCount.current = 0;
      if (!data.failure && !data.ready) generation.current = data.generation;
    } catch (error) {
      if (!controller.signal.aborted && version === epoch.current) setRequestError(navigator.onLine ? (error instanceof Error ? error.message : "Não foi possível iniciar a conexão.") : "Este aparelho está sem acesso à internet. Verifique a conexão e tente novamente.");
    } finally {
      if (request.current === controller) request.current = null;
      generating.current = false;
      if (version === epoch.current) setBusy(false);
    }
  }

  /** Resolves to the server's answer; the caller owns success/failure feedback. */
  async function release(phone: string): Promise<{ ok: true; unlinked: boolean } | { ok: false; message: string }> {
    if (generating.current) return { ok: false, message: "Aguarde a operação em andamento." };
    cancel(); generating.current = true; setBusy(true);
    const version = epoch.current;
    try {
      const response = await fetch("/api/sender-number", { method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ phone }), signal: AbortSignal.timeout(50_000) });
      const data = await response.json();
      if (!data.view) return { ok: false, message: data.error ?? "Não foi possível desconectar o número." };
      if (data.view.failure) return { ok: false, message: data.view.failure.message };
      if (version === epoch.current) {
        generation.current = null; operationFailure.current = null; pollCount.current = 0; stopped.current = false;
        setView(data.view); setRequestError(null); setPollingStopped(false);
      }
      return { ok: true, unlinked: data.unlinked };
    } catch {
      return { ok: false, message: navigator.onLine ? "Não conseguimos confirmar a desconexão. Verifique o estado do número." : "Este aparelho está sem acesso à internet. Verifique a conexão e tente novamente." };
    } finally {
      generating.current = false;
      if (version === epoch.current) setBusy(false);
    }
  }

  const retrySeconds =view?.retryAt ? Math.max(0, Math.ceil((Date.parse(view.retryAt) - clock) / 1_000)) : 0;
  return { view, busy, requestError, method, phone, setPhone, warmUp, setWarmUp, chooseMethod, begin, release, refresh, retrySeconds, pollingStopped, generation };
}
