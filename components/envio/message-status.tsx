"use client";

// A Message's situation: WhatsApp-style ticks once it has left (Enviada ✓, Entregue ✓✓, Lida ✓✓ in blue),
// a StatusMark before that or when it failed.

import { Check, CheckCheck } from "lucide-react";

import StatusMark from "@/components/react-bits/status-mark";
import { messageStatusDisplay } from "@/lib/status-display";
import { messageStatusInEnvio } from "@/lib/envio-tracking-view";
import { cn } from "cn";
import type { CampaignStatusType } from "@/types/campaign";
import type { RecipientStatus } from "@/types/envio-tracking";

export function MessageStatus({ status, envioStatus }: { status: RecipientStatus; envioStatus?: CampaignStatusType }): React.ReactElement {
  const display = messageStatusDisplay(envioStatus ? messageStatusInEnvio(status, envioStatus) : status);
  if (!display.tick) return <StatusMark size={16} fontSize={13} status={display.status} label={display.label} />;

  const Icon = display.tick === "sent" ? Check : CheckCheck;
  return (
    <span className={cn("inline-flex items-center gap-1.5 align-middle text-[13px] leading-[1.25]", display.tick === "read" ? "font-medium text-read" : "text-muted-foreground")}>
      <Icon aria-hidden className="size-4 shrink-0" strokeWidth={2.25} />
      {display.label}
    </span>
  );
}
