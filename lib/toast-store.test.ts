import { describe, expect, it, vi } from "vitest";
import { createToastStore, DEFAULT_DURATION } from "@/lib/toast-store";

describe("toast store", () => {
  it("adds toasts in order with kind defaults for the timeout", () => {
    const store = createToastStore();
    store.add("success", "Salvo");
    store.add("error", "Falhou", { description: "Tente de novo" });
    const [a, b] = store.getSnapshot();
    expect(a).toMatchObject({ message: "Salvo", kind: "success", open: true, duration: DEFAULT_DURATION.success });
    expect(b).toMatchObject({ description: "Tente de novo", duration: DEFAULT_DURATION.error });
    expect(b.duration).toBeGreaterThan(a.duration);
  });

  it("lets a call override the timeout, including 0 for sticky", () => {
    const store = createToastStore();
    store.add("default", "Fixa", { duration: 0 });
    expect(store.getSnapshot()[0].duration).toBe(0);
  });

  it("dismiss closes without removing; remove deletes", () => {
    const store = createToastStore();
    const id = store.add("default", "Oi");
    store.dismiss(id);
    expect(store.getSnapshot()[0].open).toBe(false);
    store.remove(id);
    expect(store.getSnapshot()).toHaveLength(0);
  });

  it("dismiss without an id closes everything", () => {
    const store = createToastStore();
    store.add("default", "a");
    store.add("default", "b");
    store.dismiss();
    expect(store.getSnapshot().every((t) => !t.open)).toBe(true);
  });

  it("starts closing the oldest toast when the stack overflows", () => {
    const store = createToastStore(2);
    store.add("default", "1");
    store.add("default", "2");
    store.add("default", "3");
    expect(store.getSnapshot().map((t) => t.open)).toEqual([false, true, true]);
  });

  it("notifies subscribers until they unsubscribe", () => {
    const store = createToastStore();
    const listener = vi.fn();
    const off = store.subscribe(listener);
    const id = store.add("default", "x");
    store.dismiss(id);
    expect(listener).toHaveBeenCalledTimes(2);
    off();
    store.remove(id);
    expect(listener).toHaveBeenCalledTimes(2);
  });
});
