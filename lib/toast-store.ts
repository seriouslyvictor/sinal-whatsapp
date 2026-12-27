/**
 * Plain queue behind the app toasts (no DOM): add, dismiss, remove, evict.
 * Use `toast.*` from @/components/feedback/toast; this is its testable core.
 */

export type ToastKind = "default" | "success" | "error";

export interface ToastAction {
  label: string;
  onClick: () => void;
}

export interface ToastOptions {
  description?: string;
  action?: ToastAction;
  /** Milliseconds before auto-dismiss; 0 keeps the toast until closed. */
  duration?: number;
}

export interface ToastItem {
  id: string;
  kind: ToastKind;
  message: string;
  description?: string;
  action?: ToastAction;
  duration: number;
  /** False while the toast animates out; it is removed once the card reports closed. */
  open: boolean;
}

export const DEFAULT_DURATION: Record<ToastKind, number> = {
  default: 4000,
  success: 4000,
  error: 7000,
};

export const MAX_TOASTS = 4;

export function createToastStore(maxToasts: number = MAX_TOASTS) {
  let items: ToastItem[] = [];
  let counter = 0;
  const listeners = new Set<() => void>();

  const set = (next: ToastItem[]) => {
    items = next;
    listeners.forEach((listener) => listener());
  };

  return {
    add(kind: ToastKind, message: string, options: ToastOptions = {}): string {
      counter += 1;
      const id = `toast-${counter}`;
      const item: ToastItem = {
        id,
        kind,
        message,
        description: options.description,
        action: options.action,
        duration: options.duration ?? DEFAULT_DURATION[kind],
        open: true,
      };
      const next = [...items, item];
      // Oldest open toasts start leaving when the stack overflows.
      let excess = next.filter((t) => t.open).length - maxToasts;
      set(
        next.map((t) => {
          if (excess > 0 && t.open) {
            excess -= 1;
            return { ...t, open: false };
          }
          return t;
        }),
      );
      return id;
    },
    /** Start the exit animation; the card calls `remove` when it is gone. */
    dismiss(id?: string): void {
      set(items.map((t) => (id === undefined || t.id === id ? { ...t, open: false } : t)));
    },
    remove(id: string): void {
      set(items.filter((t) => t.id !== id));
    },
    subscribe(listener: () => void): () => void {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    getSnapshot: (): readonly ToastItem[] => items,
  };
}

export type ToastStore = ReturnType<typeof createToastStore>;
