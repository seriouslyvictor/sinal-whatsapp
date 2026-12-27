"use client";

// App toasts: `toast.success("Salvo")`, `toast.error(msg, { description, action })`, `toast(msg)`; mount <Toaster /> once.
// Built on the SwipeToast card; the queue lives in lib/toast-store.ts.

import { useSyncExternalStore } from "react";
import { HugeiconsIcon } from "@hugeicons/react";
import { CheckmarkCircle02Icon, MultiplicationSignCircleIcon } from "@hugeicons/core-free-icons";

import SwipeToast from "@/components/react-bits/swipe-toast";
import { createToastStore, type ToastKind, type ToastOptions } from "@/lib/toast-store";

export type { ToastAction, ToastOptions } from "@/lib/toast-store";

const store = createToastStore();

function show(kind: ToastKind) {
  return (message: string, options?: ToastOptions) => store.add(kind, message, options);
}

export const toast = Object.assign(show("default"), {
  success: show("success"),
  error: show("error"),
  /** Close one toast by the id a `toast()` call returned, or all when omitted. */
  dismiss: (id?: string) => store.dismiss(id),
});

const NO_ITEMS: readonly never[] = [];

const ICONS: Partial<Record<ToastKind, { icon: typeof CheckmarkCircle02Icon; className: string }>> = {
  success: { icon: CheckmarkCircle02Icon, className: "text-success" },
  error: { icon: MultiplicationSignCircleIcon, className: "text-destructive" },
};

export function Toaster() {
  const items = useSyncExternalStore(store.subscribe, store.getSnapshot, () => NO_ITEMS);

  return (
    <section
      aria-label="Notificações"
      className="pointer-events-none fixed right-4 bottom-4 z-[100] flex w-[min(356px,calc(100vw-2rem))] flex-col sm:right-6 sm:bottom-6"
    >
      {items.map((item) => {
        const visual = ICONS[item.kind];
        return (
          <div key={item.id} className="pointer-events-auto">
            <SwipeToast
              inline
              closeButton
              title={item.message}
              description={item.description}
              icon={
                visual ? <HugeiconsIcon icon={visual.icon} strokeWidth={2} className={visual.className} /> : undefined
              }
              actionLabel={item.action?.label}
              onAction={item.action?.onClick}
              duration={item.duration}
              open={item.open}
              onClose={() => store.remove(item.id)}
            />
          </div>
        );
      })}
    </section>
  );
}
