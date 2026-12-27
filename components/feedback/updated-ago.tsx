"use client";

// <UpdatedAgo at={lastUpdated} /> renders "atualizado há 12s", ticking every second.

import { useUpdatedAgo } from "@/lib/updated-ago";

export function UpdatedAgo({ at, className }: { at: Date | null; className?: string }) {
  const text = useUpdatedAgo(at);
  return <span className={className ?? "text-xs text-muted-foreground tabular-nums"}>{text}</span>;
}
