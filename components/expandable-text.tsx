"use client";

import { useId, useLayoutEffect, useRef, useState } from "react";
import { ChevronDown } from "lucide-react";
import { cn } from "cn";

import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleTrigger } from "@/components/ui/collapsible";

/**
 * Text in a list item, shown as a preview of its first lines so the next item
 * stays in view (CODING_STANDARDS.md, "List items show a preview"). "Mostrar
 * tudo" appears only when the text is actually cut. Built on the shadcn
 * Collapsible; React Bits has no equivalent.
 */
export function ExpandableText({
  children,
  className,
}: {
  children: React.ReactNode;
  /** Classes for the text itself. */
  className?: string;
}): React.ReactElement {
  const id = useId();
  const ref = useRef<HTMLParagraphElement>(null);
  const [expanded, setExpanded] = useState(false);
  const [clipped, setClipped] = useState(false);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || expanded) return;
    const measure = () => setClipped(el.scrollHeight > el.clientHeight + 1);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [children, expanded]);

  return (
    <Collapsible open={expanded} onOpenChange={setExpanded}>
      <p ref={ref} id={id} className={cn(className, !expanded && "line-clamp-4")}>
        {children}
      </p>
      {(clipped || expanded) && (
        // The text stays on screen as the preview, so the trigger controls it
        // directly instead of a CollapsibleContent.
        <CollapsibleTrigger asChild aria-controls={id}>
          <Button variant="ghost" size="xs" className="mt-1 -ml-3 h-11 text-muted-foreground md:h-7">
            {expanded ? "Mostrar menos" : "Mostrar tudo"}
            <ChevronDown
              aria-hidden
              data-icon="inline-end"
              className={cn("transition-transform duration-150", expanded && "rotate-180")}
            />
          </Button>
        </CollapsibleTrigger>
      )}
    </Collapsible>
  );
}
