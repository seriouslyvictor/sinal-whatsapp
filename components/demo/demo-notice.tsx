"use client";

import { FlaskConical } from "lucide-react";

import { Button } from "@/components/ui/button";
import { BASE_PATH } from "@/lib/demo/config";

/** Says, on every screen, that this is a demo: nobody receives anything. */
export function DemoNotice(): React.ReactElement {
  async function restart(): Promise<void> {
    const { restartDemo } = await import("@/lib/demo/install");
    restartDemo(`${BASE_PATH}/`);
  }

  return (
    <div role="note" className="flex shrink-0 items-center gap-2 border-b bg-primary/10 px-4 py-1.5 text-xs">
      <FlaskConical aria-hidden className="size-4 shrink-0" />
      <p className="min-w-0 flex-1">
        Demonstração: as pessoas são fictícias e nenhuma mensagem é enviada.
        <span className="hidden sm:inline"> Os envios andam mais rápido do que na vida real.</span>
      </p>
      <Button type="button" variant="outline" size="xs" onClick={() => void restart()}>
        Recomeçar
      </Button>
    </div>
  );
}
