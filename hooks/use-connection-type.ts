"use client";

import { useEffect, useState } from "react";
import type { ConnectionTypeView } from "@/lib/connection-type";

const FAILED = "Não foi possível ver o tipo de conexão agora.";

/** The Número de envio's Tipo de conexão, read once from the server. */
export function useConnectionType() {
  const [view, setView] = useState<ConnectionTypeView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const response = await fetch("/api/sender-number/connection-type", { cache: "no-store" });
        const data = await response.json().catch(() => null);
        if (!active) return;
        if (response.ok && data && "connectionType" in data) setView(data as ConnectionTypeView);
        else setError(data?.error ?? FAILED);
      } catch {
        if (active) setError(FAILED);
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => { active = false; };
  }, []);

  return { view, error, loading };
}
