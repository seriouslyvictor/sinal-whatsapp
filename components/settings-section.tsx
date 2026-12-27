import type { ReactNode } from "react";
import { cn } from "cn";

import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";

/** One group of settings: what it is, its rows, and what can be done with them. */
export function SettingsSection({
  title,
  description,
  children,
  footer,
  className,
}: {
  title: string;
  description?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  className?: string;
}) {
  return (
    <Card size="sm" className={className}>
      <CardHeader>
        <CardTitle>
          <h2>{title}</h2>
        </CardTitle>
        {description && <CardDescription>{description}</CardDescription>}
      </CardHeader>
      <CardContent>
        <div className="divide-y">{children}</div>
      </CardContent>
      {footer && <CardFooter className="flex-wrap justify-between gap-3">{footer}</CardFooter>}
    </Card>
  );
}

/** A setting's name and explanation next to its control, one above the other on a phone. */
export function SettingsRow({
  id,
  label,
  description,
  changed,
  children,
  align = "center",
}: {
  /** The control's id: the label targets it and the hint describes it (`${id}-hint`). */
  id?: string;
  label: string;
  description?: ReactNode;
  changed?: boolean;
  children: ReactNode;
  align?: "center" | "start";
}) {
  const Name = id ? "label" : "span";
  return (
    <div className={cn("grid gap-2 py-4 first:pt-0 last:pb-0 md:grid-cols-2 md:gap-8", align === "center" && "md:items-center")}>
      <div>
        <Name {...(id ? { htmlFor: id } : {})} className="text-sm font-semibold">
          {label}
        </Name>
        {changed && (
          <Badge variant="secondary" className="ml-2">
            Alterado
          </Badge>
        )}
        {description && (
          <p id={id && `${id}-hint`} className="text-sm text-muted-foreground">
            {description}
          </p>
        )}
      </div>
      <div className="min-w-0">{children}</div>
    </div>
  );
}
