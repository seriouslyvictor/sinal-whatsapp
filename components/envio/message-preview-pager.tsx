"use client";

import { useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";

import { MessagePreview } from "@/components/envio/message-preview";
import { Button } from "@/components/ui/button";
import type { ImageSource } from "@/lib/template-image-view";
import type { OptOutPreview } from "@/lib/opt-out";
import type { RecipientPreview } from "@/types/envio-tracking";

// shadcn Buttons, not the React Bits Carousel: its cards have a fixed aspect
// ratio, and these messages vary in height and expand with "Mostrar tudo".
/** Steps through the first Recipients' messages, as a mail merge preview does. */
export function MessagePreviewPager({
  previews,
  image,
  optOut,
}: {
  previews: RecipientPreview[];
  image: ImageSource | null;
  optOut: OptOutPreview | null;
}): React.ReactElement | null {
  const [index, setIndex] = useState(0);
  if (previews.length === 0) return null;
  const current = Math.min(index, previews.length - 1);
  const preview = previews[current];

  return (
    <section aria-labelledby="previa-titulo" className="flex w-full max-w-sm flex-col gap-2">
      <h3 id="previa-titulo" className="text-sm font-medium">
        Como as primeiras mensagens vão chegar
      </h3>
      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0">
          <p className="truncate text-sm font-medium">{preview.name ?? preview.phone}</p>
          {preview.name && <p className="font-mono text-xs text-muted-foreground">{preview.phone}</p>}
        </div>
        {previews.length > 1 && (
          <div className="flex shrink-0 items-center gap-1">
            <Button
              variant="outline"
              size="icon-lg" className="md:size-7"
              aria-label="Mensagem anterior"
              disabled={current === 0}
              onClick={() => setIndex(current - 1)}
            >
              <ChevronLeft aria-hidden />
            </Button>
            <span aria-live="polite" className="min-w-12 text-center text-xs tabular-nums text-muted-foreground">
              {current + 1} de {previews.length}
            </span>
            <Button
              variant="outline"
              size="icon-lg" className="md:size-7"
              aria-label="Próxima mensagem"
              disabled={current === previews.length - 1}
              onClick={() => setIndex(current + 1)}
            >
              <ChevronRight aria-hidden />
            </Button>
          </div>
        )}
      </div>
      {/* Keyed so each Recipient's message starts as a preview again. */}
      <MessagePreview key={preview.id} image={image} text={preview.text} optOut={optOut} />
    </section>
  );
}
