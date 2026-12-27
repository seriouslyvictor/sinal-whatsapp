import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { AssistenteTurnStatus } from "@/components/assistente/assistente-orb";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("AssistenteTurnStatus", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  it("says it is ready when nothing is running", () => {
    act(() => root.render(<AssistenteTurnStatus state="idle" />));
    expect(container.textContent).toBe("Pronto para continuar");
    expect(container.querySelector(".orb")?.getAttribute("data-state")).toBe("idle");
  });

  it("shows the tool in use instead of a phrase, as thinking", () => {
    act(() => root.render(<AssistenteTurnStatus state="speaking" label="Procurando o Modelo…" />));
    expect(container.textContent).toBe("Procurando o Modelo…");
    expect(container.querySelector(".orb")?.getAttribute("data-state")).toBe("thinking");
  });
});
