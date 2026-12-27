"use client";

/**
 * The Assistente's presence in the chat: a small CSS orb that shows whether it
 * is waiting, listening, thinking or writing, and a line of text saying so.
 * The motion lives in globals.css (.orb) and stops under reduced motion.
 */

import { useEffect, useState } from "react";
import type { LucideIcon } from "lucide-react";
import { cn } from "cn";

import { Button } from "@/components/ui/button";

export type OrbState = "idle" | "listening" | "thinking" | "speaking";

export type AssistenteSuggestion = { icon: LucideIcon; label: string };

const PHRASES: Record<OrbState, readonly string[]> = {
  idle: ["Pronto para continuar"],
  listening: ["Acompanhando…"],
  thinking: [
    "Folheando os modelos…",
    "Alinhando os campos…",
    "Costurando os detalhes…",
    "Conferindo cada campo…",
  ],
  speaking: ["Escrevendo a resposta…", "Montando a sugestão…"],
};

const PHRASE_MS = 2500;

/** What the Assistente is doing, in words. A label (the tool in use) wins over the rotating phrases. */
export function AssistenteStatus({ state, label }: { state: OrbState; label?: string | null }): React.ReactElement {
  const phrases = PHRASES[state];
  const [step, setStep] = useState(0);

  useEffect(() => {
    if (label || phrases.length === 1) return;
    const timer = setInterval(() => setStep((n) => n + 1), PHRASE_MS);
    return () => clearInterval(timer);
  }, [label, phrases]);

  const text = label ?? phrases[step % phrases.length];
  return (
    <span aria-live="polite" className="text-sm text-muted-foreground">
      <span key={text} className="inline-block animate-in fade-in duration-300 motion-reduce:animate-none">
        {text}
      </span>
    </span>
  );
}

export function AssistenteOrb({
  size,
  state,
  className,
}: {
  size: number;
  state: OrbState;
  className?: string;
}): React.ReactElement {
  return (
    <span
      aria-hidden
      data-state={state}
      className={cn("orb block shrink-0", className)}
      style={{ width: size, height: size }}
    />
  );
}

/** Before the first message: what the Assistente does and three ways to start. */
export function AssistenteWelcome({
  state,
  suggestions,
  onPick,
}: {
  state: OrbState;
  suggestions: readonly AssistenteSuggestion[];
  onPick: (text: string) => void;
}): React.ReactElement {
  return (
    <div className="m-auto grid w-full max-w-xl gap-6 p-4">
      <div className="flex items-center gap-5">
        <AssistenteOrb size={72} state={state} />
        <div>
          <h2 className="text-2xl font-bold">O que vamos fazer hoje?</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Descreva o aviso com suas palavras, anexe a planilha ou cole a lista. O Novo envio abre preenchido, e nada
            é enviado daqui.
          </p>
        </div>
      </div>
      <ul className="grid gap-2" aria-label="Sugestões">
        {suggestions.map(({ icon: Icon, label }) => (
          <li key={label}>
            <Button
              variant="outline"
              onClick={() => onPick(label)}
              className="h-auto min-h-11 w-full justify-start gap-3 px-3 py-2 text-left text-sm font-normal tracking-normal whitespace-normal normal-case"
            >
              <Icon aria-hidden className="text-primary" />
              {label}
            </Button>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Under the latest message once the conversation has started. */
export function AssistenteTurnStatus({ state, label }: { state: OrbState; label?: string | null }): React.ReactElement {
  const shown = label ? "thinking" : state;
  return (
    <div className="flex items-center gap-3">
      <AssistenteOrb size={24} state={shown} />
      <AssistenteStatus key={shown} state={shown} label={label} />
    </div>
  );
}
