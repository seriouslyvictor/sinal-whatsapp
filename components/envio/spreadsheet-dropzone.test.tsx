import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { SpreadsheetDropzone } from "@/components/envio/spreadsheet-dropzone";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("SpreadsheetDropzone", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
  });

  it("associates the label and hidden file input by id with semantic theme tokens", async () => {
    const onFileSelect = vi.fn();

    await act(async () => {
      root.render(<SpreadsheetDropzone id="custom-sheet-input" onFileSelect={onFileSelect} />);
    });

    const label = container.querySelector("label");
    const input = container.querySelector<HTMLInputElement>("input[type='file']");

    expect(label?.getAttribute("for")).toBe("custom-sheet-input");
    expect(label?.className).toContain("border-border");
    expect(label?.className).toContain("hover:border-ring/60");
    expect(input?.id).toBe("custom-sheet-input");
    expect(input?.accept).toBe(".xlsx,.xls,.csv");
    expect(container.textContent).toContain("Clique ou arraste a planilha aqui");
    expect(container.textContent).toContain("Arquivo .xlsx, .xls ou .csv, com até 10 MB");
    expect(container.querySelector("svg.lucide-file-spreadsheet")).not.toBeNull();
  });

  it("renders the loading spinner with reduced-motion and aria-hidden attributes", async () => {
    const onFileSelect = vi.fn();

    await act(async () => {
      root.render(<SpreadsheetDropzone id="loading-sheet-input" loading onFileSelect={onFileSelect} />);
    });

    const spinner = container.querySelector("svg");
    expect(spinner).not.toBeNull();
    expect(spinner?.getAttribute("aria-hidden")).toBe("true");
    expect(spinner?.getAttribute("class")).toContain("motion-reduce:animate-none");
    expect(spinner?.getAttribute("class")).toContain("text-muted-foreground");
    expect(container.querySelector("svg.lucide-file-spreadsheet")).toBeNull();
  });

  it("updates drag-over styling and forwards dropped files to onFileSelect", async () => {
    const onFileSelect = vi.fn();
    const file = new File(["Nome,Telefone\nAna,11987654321\n"], "lista.csv", { type: "text/csv" });

    await act(async () => {
      root.render(<SpreadsheetDropzone id="drop-sheet-input" onFileSelect={onFileSelect} />);
    });

    const label = container.querySelector("label")!;

    await act(async () => {
      label.dispatchEvent(new Event("dragover", { bubbles: true, cancelable: true }));
    });
    expect(label.className).toContain("border-ring");
    expect(label.className).toContain("bg-muted/50");

    await act(async () => {
      const dropEvent = new Event("drop", { bubbles: true, cancelable: true });
      Object.defineProperty(dropEvent, "dataTransfer", {
        value: { files: [file] },
      });
      label.dispatchEvent(dropEvent);
    });

    expect(onFileSelect).toHaveBeenCalledTimes(1);
    expect(onFileSelect).toHaveBeenCalledWith(file);
    expect(label.className).toContain("border-border");
  });
});
