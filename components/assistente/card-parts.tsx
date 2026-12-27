import type { ReactNode } from "react";
import { cn } from "cn";

import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";

/** The frame of every card in the Assistente chat: what it is, its content, and what the Operator can do. */
export function ChatCard({
  title,
  label,
  description,
  children,
  footer,
}: {
  title: string;
  /** Read instead of the title by a screen reader. */
  label?: string;
  description?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
}): React.ReactElement {
  return (
    <Card size="sm" role="region" aria-label={label ?? title} className="border-l-2 border-l-primary">
      <CardHeader>
        <CardTitle className="text-base tracking-normal normal-case">{title}</CardTitle>
        {description && <CardDescription className="space-y-1">{description}</CardDescription>}
      </CardHeader>
      <CardContent>{children}</CardContent>
      {footer && <CardFooter className="flex-wrap justify-end gap-2">{footer}</CardFooter>}
    </Card>
  );
}

export function FieldError({ id, messages }: { id?: string; messages: readonly string[] }): React.ReactElement | null {
  if (messages.length === 0) return null;
  return (
    <div id={id} role="alert" className="text-xs text-destructive-ink">
      {messages.map((message) => (
        <p key={message}>{message}</p>
      ))}
    </div>
  );
}

export function FieldHint({ id, children, className }: { id?: string; children: ReactNode; className?: string }) {
  return (
    <p id={id} className={cn("text-xs text-muted-foreground", className)}>
      {children}
    </p>
  );
}
