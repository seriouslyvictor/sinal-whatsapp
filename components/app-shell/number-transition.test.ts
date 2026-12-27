import { describe, expect, it } from "vitest";

import { justConnected } from "./number-transition";

describe("justConnected", () => {
  it("announces disconnected -> connected", () => {
    expect(justConnected("disconnected", "connected")).toBe(true);
  });

  it("ignores the first load and unknown reads", () => {
    expect(justConnected(null, "connected")).toBe(false);
    expect(justConnected("checking", "connected")).toBe(false);
    expect(justConnected("unknown", "connected")).toBe(false);
  });

  it("ignores staying connected or other targets", () => {
    expect(justConnected("connected", "connected")).toBe(false);
    expect(justConnected("connected", "disconnected")).toBe(false);
  });
});
