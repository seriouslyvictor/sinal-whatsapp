import type { ReactNode } from "react";
import { CircleAlert, CircleHelp } from "lucide-react";
import { cn } from "cn";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";

/** A standing note inside a screen: something to know (info) or to be careful about (warning). */
export function Banner({
  tone = "info",
  title,
  children,
  className,
}: {
  tone?: "info" | "warning";
  title?: string;
  children: ReactNode;
  className?: string;
}) {
  const warning = tone === "warning";
  return (
    <Alert role="note" className={cn(warning && "text-warning-ink after:bg-warning", className)}>
      {warning ? <CircleAlert aria-hidden /> : <CircleHelp aria-hidden />}
      {title && <AlertTitle>{title}</AlertTitle>}
      <AlertDescription>{children}</AlertDescription>
    </Alert>
  );
}
