import { cn } from "cn";

import { ExpandableText } from "@/components/expandable-text";
import { splitBodySegments } from "@/lib/template-view";

/** A Modelo's text with each Campo highlighted, as on the Modelos screen. */
export function TemplateBody({
  body,
  preview = false,
  className,
}: {
  body: string;
  /** In a list: show the first lines, with "Mostrar tudo". */
  preview?: boolean;
  className?: string;
}): React.ReactElement {
  const classes = cn(
    "whitespace-pre-wrap text-[13px] leading-relaxed text-neutral-700 dark:text-neutral-300",
    className
  );
  const text = splitBodySegments(body).map((segment, index) =>
    segment.type === "campo" ? (
      <mark
        key={index}
        className="mx-0.5 rounded-sm bg-emerald-100 px-1.5 py-0.5 font-mono text-xs text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300"
      >
        {segment.value}
      </mark>
    ) : (
      <span key={index}>{segment.value}</span>
    )
  );
  return preview ? (
    <ExpandableText className={classes}>{text}</ExpandableText>
  ) : (
    <p className={classes}>{text}</p>
  );
}
