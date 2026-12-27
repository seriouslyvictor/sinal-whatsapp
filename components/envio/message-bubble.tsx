import { cn } from "cn";

import { TemplateImage } from "@/components/templates/template-image";
import type { ImageSource } from "@/lib/template-image-view";

/** A message as WhatsApp draws it: the Modelo's image, when it has one, above the text. One width everywhere it appears. */
export function MessageBubble({
  image,
  children,
  className,
}: {
  image: ImageSource | null;
  children: React.ReactNode;
  className?: string;
}): React.ReactElement {
  return (
    <div
      className={cn(
        "flex w-full max-w-sm flex-col gap-2 rounded-lg bg-emerald-50 p-3 text-sm text-neutral-900 dark:bg-emerald-950/40 dark:text-neutral-100",
        className
      )}
    >
      {image && <TemplateImage src={image.src} alt={image.alt} className="w-full" />}
      {children}
    </div>
  );
}
