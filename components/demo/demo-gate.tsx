"use client";

import type { ReactNode } from "react";

import { installDemo } from "@/lib/demo/install";

// On load, before any child mounts: the screens ask the API from their first effect.
installDemo();

/** Renders the app once the demo's in-browser API is in place. */
export function DemoGate({ children }: { children: ReactNode }): React.ReactElement {
  return <>{children}</>;
}
