"use client";

import dynamic from "next/dynamic";
import { useEffect, useState } from "react";

import type { TemplateSummary } from "@/types/template";

const AssistenteChat = dynamic(
  () => import("@/components/assistente/assistente-chat").then((mod) => ({ default: mod.AssistenteChat })),
  {
    ssr: false,
    loading: () => (
      <div aria-hidden className="h-full border bg-card" />
    ),
  },
);

/**
 * The Assistente's place on Início: shown only when this installation has it
 * configured (a qualifying provider key). Without it, Início is unchanged and
 * the full AssistenteChat bundle is never downloaded.
 */
export function AssistenteSection({
  className = "h-[520px]",
  onAvailabilityChange,
}: {
  className?: string;
  onAvailabilityChange?: (available: boolean) => void;
} = {}): React.ReactElement | null {
  const [available, setAvailable] = useState(false);
  const [templates, setTemplates] = useState<TemplateSummary[] | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/assistant")
      .then((response) => (response.ok ? response.json() : { available: false }))
      .then((data: { available?: boolean }) => {
        const isAvailable = data.available === true;
        if (!cancelled) {
          setAvailable(isAvailable);
          onAvailabilityChange?.(isAvailable);
        }
      })
      .catch(() => {
        if (!cancelled) onAvailabilityChange?.(false);
      });
    return () => {
      cancelled = true;
    };
  }, [onAvailabilityChange]);

  // The offer card shows the Modelo's text, which the chat never receives.
  useEffect(() => {
    if (!available) return;
    let cancelled = false;
    fetch("/api/templates")
      .then((response) => (response.ok ? response.json() : { templates: [] }))
      .then((data: { templates: TemplateSummary[] }) => {
        if (!cancelled) setTemplates(data.templates);
      })
      .catch(() => {
        if (!cancelled) setTemplates([]);
      });
    return () => {
      cancelled = true;
    };
  }, [available]);

  if (!available) return null;
  return (
    <section aria-label="Assistente" className={className}>
      <AssistenteChat
        templates={templates}
        onTemplateSaved={(template) => setTemplates((current) => [...(current ?? []), template])}
      />
    </section>
  );
}
