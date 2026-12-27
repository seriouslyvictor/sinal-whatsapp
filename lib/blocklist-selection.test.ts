import { describe, expect, it } from "vitest";

import {
  buildImportPayload,
  countOptOuts,
  filterRows,
  importPreviewSummary,
  isJustificationValid,
  removalToastTitle,
  selectionState,
  toggleAllVisible,
  toggleId,
  visibleSelection,
  type SelectableRow,
} from "./blocklist-selection";

const rows: SelectableRow[] = [
  { id: "a", phone: "+55 11 98765-4321", optedOut: false },
  { id: "b", phone: "+55 21 91234-5678", optedOut: true },
  { id: "c", phone: "+55 11 90000-1111", optedOut: true },
];

describe("filterRows", () => {
  it("returns everything for a blank query", () => {
    expect(filterRows(rows, "  ")).toHaveLength(3);
  });
  it("matches by digits, ignoring punctuation", () => {
    expect(filterRows(rows, "(11) 98765").map((r) => r.id)).toEqual(["a"]);
    expect(filterRows(rows, "5511").map((r) => r.id)).toEqual(["a", "c"]);
  });
  it("returns nothing when no number matches", () => {
    expect(filterRows(rows, "999")).toEqual([]);
  });
});

describe("selection", () => {
  it("toggles one id on and off without mutating", () => {
    const empty = new Set<string>();
    const one = toggleId(empty, "a");
    expect([...one]).toEqual(["a"]);
    expect(empty.size).toBe(0);
    expect(toggleId(one, "a").size).toBe(0);
  });

  it("select-all selects only the visible rows and keeps hidden selections", () => {
    const next = toggleAllVisible(new Set(["b"]), ["a", "c"]);
    expect([...next].sort()).toEqual(["a", "b", "c"]);
  });

  it("select-all clears only the visible rows when all are already selected", () => {
    const next = toggleAllVisible(new Set(["a", "c", "b"]), ["a", "c"]);
    expect([...next]).toEqual(["b"]);
  });

  it("reports none, some and all for the visible rows", () => {
    expect(selectionState(new Set(), ["a", "c"])).toBe("none");
    expect(selectionState(new Set(["a"]), ["a", "c"])).toBe("some");
    expect(selectionState(new Set(["a", "c", "b"]), ["a", "c"])).toBe("all");
    expect(selectionState(new Set(["a"]), [])).toBe("none");
  });

  it("counts opt-outs among the selected rows only", () => {
    expect(countOptOuts(rows, new Set(["a", "b"]))).toBe(1);
    expect(countOptOuts(rows, new Set(["b", "c"]))).toBe(2);
    expect(countOptOuts(rows, new Set())).toBe(0);
  });
});

describe("isJustificationValid", () => {
  it("is not needed without opt-outs", () => {
    expect(isJustificationValid(0, "")).toBe(true);
  });
  it("is required and non-blank with opt-outs", () => {
    expect(isJustificationValid(1, "   ")).toBe(false);
    expect(isJustificationValid(2, "Nova matrícula com autorização")).toBe(true);
  });
});

describe("importPreviewSummary", () => {
  it("joins the three counts", () => {
    expect(importPreviewSummary({ newCount: 12, duplicateCount: 3, invalidCount: 1 })).toBe(
      "12 novos · 3 já na lista · 1 inválido",
    );
    expect(importPreviewSummary({ newCount: 1, duplicateCount: 1, invalidCount: 2 })).toBe(
      "1 novo · 1 já na lista · 2 inválidos",
    );
  });
});

describe("buildImportPayload", () => {
  const data = [
    { Nome: "Ana", Tel: "11987654321" },
    { Nome: "Bia", Tel: "" },
    { Nome: "Cris", Tel: "123" },
  ];
  it("numbers rows as the spreadsheet shows them (header is row 1) and skips blanks", () => {
    expect(buildImportPayload(data, "Tel")).toEqual([
      { rowNumber: 2, value: "11987654321" },
      { rowNumber: 4, value: "123" },
    ]);
  });
});

describe("removalToastTitle", () => {
  it("names one or many numbers", () => {
    expect(removalToastTitle(1)).toBe("Número removido da lista");
    expect(removalToastTitle(3)).toBe("3 números removidos da lista");
  });
});

describe("visibleSelection", () => {
  it("drops selected rows the current search hides, so a removal only touches what staff can see", () => {
    const selected = new Set(["a", "b", "c"]);
    expect([...visibleSelection(selected, ["a", "c"])]).toEqual(["a", "c"]);
  });
});
