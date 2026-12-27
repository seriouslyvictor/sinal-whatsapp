/**
 * Puts the demo's API in front of the browser's fetch. Every request to /api/
 * is answered here; the rest (pages, scripts) goes out as usual.
 */
import { createDemoBackend } from "@/lib/demo/backend";
import { seedDemoState, type DemoState } from "@/lib/demo/state";

const STORAGE_KEY = "sinal-demo";

/** The state outlives a reload of the tab, and ends with the tab. */
function load(): DemoState {
  try {
    const stored = sessionStorage.getItem(STORAGE_KEY);
    if (stored) return JSON.parse(stored) as DemoState;
  } catch {
    // Unreadable or blocked: start afresh.
  }
  return seedDemoState(Date.now());
}

function save(state: DemoState): void {
  try {
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Blocked or full: the demo still works until the page reloads.
  }
}

let installed = false;

export function installDemo(): void {
  if (installed) return;
  installed = true;
  const network = window.fetch.bind(window);
  const handle = createDemoBackend({ state: load(), save });
  window.fetch = async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : input, location.href);
    if (url.origin !== location.origin || !url.pathname.startsWith("/api/")) return network(input, init);
    const request = new Request(input instanceof Request ? input : url, init);
    const response = await handle(request);
    request.signal.throwIfAborted();
    return response;
  };
}

/** Back to the state the demo opens with. */
export function restartDemo(home: string): void {
  try {
    sessionStorage.removeItem(STORAGE_KEY);
  } catch {
    // Nothing was stored.
  }
  location.assign(home);
}
