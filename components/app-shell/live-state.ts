"use client";

import { createContext, useCallback, useContext, useRef, useState } from "react";

import { useSenderNumber } from "@/hooks/use-sender-number";
import { useVisibilityPoll } from "@/hooks/use-visibility-poll";
import type { NumberState } from "@/lib/status-display";
import type { Campaign } from "@/types/campaign";
import type { EnvioHandoff } from "@/types/envio";

export type LiveEnvio = {
  id: string;
  name: string;
  status: "RUNNING" | "PAUSED" | "PENDING";
  totalContacts: number;
  sentCount: number;
  deliveredCount: number;
  failedCount: number;
  skippedCount: number;
};

export type LiveState = {
  envios: LiveEnvio[];
  remainingToday: number;
  perDay: number;
  sentToday: number;
};

export type { NumberState };

export const LIVE_ACTIVE_POLL_MS = 4_000;
export const LIVE_IDLE_POLL_MS = 60_000;

/** Messages that have left the queue, out of the ones this Envio will send. */
export function envioProgress(envio: LiveEnvio): { done: number; total: number; percent: number } {
  const total = Math.max(0, envio.totalContacts - envio.skippedCount);
  const done = Math.min(total, envio.sentCount + envio.failedCount);
  return { done, total, percent: total === 0 ? 0 : Math.round((done / total) * 100) };
}

/** Overlays fresh active-campaign counts and statuses from LiveState onto a campaign list. */
export function mergeLiveEnvios(campaigns: Campaign[], liveEnvios: readonly LiveEnvio[] | undefined): Campaign[] {
  if (!liveEnvios || liveEnvios.length === 0 || campaigns.length === 0) return campaigns;
  const byId = new Map(liveEnvios.map((envio) => [envio.id, envio]));
  let changed = false;
  const merged = campaigns.map((campaign) => {
    const live = byId.get(campaign.id);
    if (!live) return campaign;
    if (
      campaign.status === live.status &&
      campaign.totalContacts === live.totalContacts &&
      campaign.sentCount === live.sentCount &&
      campaign.deliveredCount === live.deliveredCount &&
      campaign.failedCount === live.failedCount &&
      campaign.skippedCount === live.skippedCount
    ) {
      return campaign;
    }
    changed = true;
    return {
      ...campaign,
      status: live.status,
      totalContacts: live.totalContacts,
      sentCount: live.sentCount,
      deliveredCount: live.deliveredCount,
      failedCount: live.failedCount,
      skippedCount: live.skippedCount,
    };
  });
  return changed ? merged : campaigns;
}

/** Polls the live status route and the Número de envio while the tab is visible. */
export function useLiveState() {
  const [state, setState] = useState<LiveState | null>(null);
  const [campaignVersion, setCampaignVersion] = useState(0);
  const sender = useSenderNumber();
  const requestRef = useRef<AbortController | null>(null);
  const activeSignatureRef = useRef<string | null>(null);

  const cancel = useCallback(() => {
    requestRef.current?.abort();
    requestRef.current = null;
  }, []);

  const refresh = useCallback(async (force = false) => {
    if (requestRef.current) {
      if (!force) return;
      requestRef.current.abort();
      requestRef.current = null;
    }
    const controller = new AbortController();
    requestRef.current = controller;
    try {
      const response = await fetch("/api/live-status", { cache: "no-store", signal: controller.signal });
      if (!response.ok || controller.signal.aborted) return;
      const next: LiveState = await response.json();
      if (controller.signal.aborted) return;
      const signature = next.envios.map((envio) => `${envio.id}:${envio.status}`).join("|");
      if (activeSignatureRef.current !== null && activeSignatureRef.current !== signature) {
        setCampaignVersion((version) => version + 1);
      }
      activeSignatureRef.current = signature;
      setState(next);
    } catch {
      // Keep the last known state; the next tick tries again.
    } finally {
      if (requestRef.current === controller) requestRef.current = null;
    }
  }, []);

  const pollIntervalMs = state !== null && state.envios.length === 0 ? LIVE_IDLE_POLL_MS : LIVE_ACTIVE_POLL_MS;

  useVisibilityPoll(() => refresh(false), pollIntervalMs, {
    onResume: () => refresh(true),
    onCleanup: cancel,
  });

  const number: NumberState = sender.requestError || sender.view?.state === "unknown"
    ? "unknown"
    : !sender.view
      ? "checking"
      : sender.view.ready
        ? "connected"
        : "disconnected";

  const notifyCampaignChange = useCallback(async () => {
    setCampaignVersion((version) => version + 1);
    await refresh(true);
  }, [refresh]);

  const control = useCallback(
    async (id: string, action: "pause" | "resume") => {
      await fetch(`/api/campaigns/${id}/${action}`, { method: "POST" });
      await notifyCampaignChange();
    },
    [notifyCampaignChange],
  );

  return { state, number, sender, control, refresh, campaignVersion, notifyCampaignChange };
}

export type ShellLiveState = ReturnType<typeof useLiveState> & {
  /** Opens the shell's Novo envio wizard. */
  openNewEnvio: () => void;
  /** Opens it already filled in from a handoff (the Assistente's offer). */
  openNewEnvioFrom: (handoff: EnvioHandoff) => void;
};

/** The app shell's live state, shared with its pages so they don't poll again. */
export const LiveStateContext = createContext<ShellLiveState | null>(null);

export function useShellLiveState(): ShellLiveState {
  const live = useContext(LiveStateContext);
  if (!live) throw new Error("useShellLiveState must be used inside the AppShell");
  return live;
}
