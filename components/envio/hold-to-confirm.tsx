"use client";

// <HoldToConfirm trigger="Excluir" holdLabel="Segure para excluir" consequence="..." onConfirm={fn} />
// A small popover keeps the Hold Button out of each row until the Operator asks for it.

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import HoldButton from "@/components/react-bits/hold-button";
import { cn } from "cn";

interface HoldToConfirmProps {
  trigger: React.ReactNode;
  triggerLabel?: string;
  triggerVariant?: "default" | "ghost" | "destructive" | "outline";
  /** "icon-sm" when `trigger` is an icon; `triggerLabel` then doubles as its tooltip. */
  triggerSize?: "default" | "sm" | "lg" | "icon-sm";
  triggerClassName?: string;
  holdLabel: string;
  doneLabel?: string;
  /** A sentence, or richer content (the send confirmation restates the whole Envio). */
  consequence: React.ReactNode;
  /** "default" for an action that isn't destructive, such as sending. */
  holdVariant?: "default" | "destructive";
  contentClassName?: string;
  disabled?: boolean;
  onConfirm: () => void;
}

export function HoldToConfirm({ trigger, triggerLabel, triggerVariant = "ghost", triggerSize = "sm", triggerClassName, holdLabel, doneLabel = "Feito", consequence, holdVariant = "destructive", contentClassName, disabled, onConfirm }: HoldToConfirmProps): React.ReactElement {
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button variant={triggerVariant} size={triggerSize} disabled={disabled} aria-label={triggerLabel} title={triggerLabel} className={cn(triggerSize === "default" && "h-11 md:h-10", triggerClassName)}>{trigger}</Button>
      </PopoverTrigger>
      <PopoverContent align="end" collisionPadding={16} className={cn("flex w-72 flex-col gap-3", contentClassName)}>
        {typeof consequence === "string" ? <p className="text-sm">{consequence}</p> : consequence}
        <HoldButton variant={holdVariant} size="md" doneLabel={doneLabel} onHold={() => { setOpen(false); onConfirm(); }}>{holdLabel}</HoldButton>
      </PopoverContent>
    </Popover>
  );
}
