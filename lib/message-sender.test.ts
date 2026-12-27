import { describe, expect, it } from "vitest";

import { typingSeconds } from "@/lib/message-sender";

describe("typingSeconds", () => {
  it("is 2 seconds for an empty or short text", () => {
    expect(typingSeconds("")).toBe(2);
    expect(typingSeconds("Oi")).toBe(2);
  });

  it("grows with the length of the text", () => {
    expect(typingSeconds("a".repeat(100))).toBeLessThan(typingSeconds("a".repeat(300)));
  });

  it("caps at 6 seconds", () => {
    expect(typingSeconds("a".repeat(400))).toBe(6);
    expect(typingSeconds("a".repeat(5000))).toBe(6);
  });
});
