"use client";

import { useEffect, useState } from "react";

import { BlocklistManager } from "@/components/blocklist/blocklist-manager";
import { Skeleton } from "@/components/ui/skeleton";
import type { BlocklistListResponse, BlocklistRow } from "@/types/blocklist";

/** Não enviar para in the demo: the list is in the browser, so the server can't read it for the page. */
export function DemoBlocklist({ emptyTitle, emptyMessage }: { emptyTitle: string; emptyMessage: string }): React.ReactElement {
  const [rows, setRows] = useState<BlocklistRow[] | null>(null);

  useEffect(() => {
    let current = true;
    void fetch("/api/blocklist")
      .then((response) => response.json() as Promise<BlocklistListResponse>)
      .then((data) => current && setRows(data.rows));
    return () => {
      current = false;
    };
  }, []);

  if (!rows) return <Skeleton className="h-64 w-full" />;
  return <BlocklistManager initialRows={rows} emptyTitle={emptyTitle} emptyMessage={emptyMessage} />;
}
