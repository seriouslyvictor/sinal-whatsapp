"use client";

import { useCallback, useState } from "react";
import { ConnectionTypeSection } from "@/components/connection-type-section";
import { SenderNumberPanel } from "@/components/sender-number-panel";
import { SenderProfilePreview, SenderProfileSection } from "@/components/sender-profile-section";
import { useSenderProfile } from "@/hooks/use-sender-profile";

/** The Número de envio page: the connection, then its WhatsApp profile and a preview once connected. */
export function SenderNumberScreen() {
  const [phone, setPhone] = useState<string | null>(null);
  const onReadyChange = useCallback((ready: boolean, readyPhone: string | null) => setPhone(ready ? readyPhone : null), []);
  const profile = useSenderProfile(phone !== null);

  return (
    <div className="space-y-6 p-4 md:p-0">
      <div>
        <h1 className="text-2xl font-bold text-foreground sm:text-3xl">Número de envio</h1>
        <p className="mt-1 text-sm text-muted-foreground sm:text-base">
          O WhatsApp da organização que envia os avisos, e como os Destinatários o veem.
        </p>
      </div>

      <div className={phone ? "grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_320px]" : "max-w-3xl"}>
        <div className="flex min-w-0 flex-col gap-6">
          <SenderNumberPanel onReadyChange={onReadyChange} />
          <ConnectionTypeSection />
          {phone && <SenderProfileSection state={profile} />}
        </div>
        {phone && <div className="lg:sticky lg:top-0"><SenderProfilePreview state={profile} phone={phone} /></div>}
      </div>
    </div>
  );
}
