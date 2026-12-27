/**
 * "atualizado agora / há 12s / há 3 min" plus a ticking hook; render it with <UpdatedAgo />.
 * `useUpdatedAgo(lastUpdated)` returns the text and re-renders every second.
 */

import { useEffect, useState } from "react";

export function formatUpdatedAgo(lastUpdated: Date | null, now: Date = new Date()): string {
  if (!lastUpdated) return "ainda não atualizado";
  const seconds = Math.max(0, Math.floor((now.getTime() - lastUpdated.getTime()) / 1000));
  if (seconds < 5) return "atualizado agora";
  if (seconds < 60) return `atualizado há ${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `atualizado há ${minutes} min`;
  return `atualizado há ${Math.floor(minutes / 60)} h`;
}

export function useUpdatedAgo(lastUpdated: Date | null): string {
  const [now, setNow] = useState(() => new Date());

  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(id);
  }, []);

  return formatUpdatedAgo(lastUpdated, now);
}
