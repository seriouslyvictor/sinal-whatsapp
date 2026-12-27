import { describe, expect, it } from "vitest";
import { justCompleted } from "./envio-transition";

describe("justCompleted", () => {
  it("is true when a running Envio becomes COMPLETED", () => {
    expect(justCompleted("RUNNING", "COMPLETED")).toBe(true);
  });
  it("is false on the first load of an already completed Envio", () => {
    expect(justCompleted(undefined, "COMPLETED")).toBe(false);
  });
  it("is false when it stays COMPLETED or moves elsewhere", () => {
    expect(justCompleted("COMPLETED", "COMPLETED")).toBe(false);
    expect(justCompleted("RUNNING", "PAUSED")).toBe(false);
  });
});
