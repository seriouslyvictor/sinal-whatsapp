import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const chatLoaderSpy = vi.fn();

vi.mock("@/components/assistente/assistente-chat", () => {
  chatLoaderSpy();
  return {
    AssistenteChat: ({ templates }: { templates: unknown[] | null }) => (
      <div data-testid="mock-assistente-chat" data-templates={templates ? String(templates.length) : "loading"} />
    ),
  };
});

async function flushMicrotasks(): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

describe("AssistenteSection", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    chatLoaderSpy.mockClear();
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    container.remove();
    vi.restoreAllMocks();
  });

  it("does not load AssistenteChat when /api/assistant reports unavailable", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ available: false }), { status: 200 }),
    );
    const onAvailabilityChange = vi.fn();
    const { AssistenteSection } = await import("@/components/assistente/assistente-section");

    act(() => {
      root.render(<AssistenteSection onAvailabilityChange={onAvailabilityChange} />);
    });
    await flushMicrotasks();

    expect(fetchSpy).toHaveBeenCalledWith("/api/assistant");
    expect(onAvailabilityChange).toHaveBeenCalledWith(false);
    expect(chatLoaderSpy).not.toHaveBeenCalled();
    expect(container.querySelector('[data-testid="mock-assistente-chat"]')).toBeNull();
  });

  it("loads AssistenteChat dynamically after /api/assistant confirms availability", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation((input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url === "/api/assistant") {
        return Promise.resolve(new Response(JSON.stringify({ available: true }), { status: 200 }));
      }
      if (url === "/api/templates") {
        return Promise.resolve(new Response(JSON.stringify({ templates: [] }), { status: 200 }));
      }
      return Promise.resolve(new Response("{}", { status: 404 }));
    });
    const onAvailabilityChange = vi.fn();
    const { AssistenteSection } = await import("@/components/assistente/assistente-section");

    act(() => {
      root.render(<AssistenteSection onAvailabilityChange={onAvailabilityChange} />);
    });

    await vi.waitFor(() => {
      expect(onAvailabilityChange).toHaveBeenCalledWith(true);
      expect(chatLoaderSpy).toHaveBeenCalled();
      expect(container.querySelector('[data-testid="mock-assistente-chat"]')).not.toBeNull();
    });
  });
});
