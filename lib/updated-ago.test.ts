import { describe, expect, it } from "vitest";
import { formatUpdatedAgo } from "@/lib/updated-ago";

const now = new Date("2026-10-04T12:00:00Z");
const ago = (s: number) => new Date(now.getTime() - s * 1000);

describe("formatUpdatedAgo", () => {
  it("reads agora for the first seconds and for clock skew", () => {
    expect(formatUpdatedAgo(ago(0), now)).toBe("atualizado agora");
    expect(formatUpdatedAgo(ago(4), now)).toBe("atualizado agora");
    expect(formatUpdatedAgo(ago(-3), now)).toBe("atualizado agora");
  });

  it("counts seconds, then minutes, then hours", () => {
    expect(formatUpdatedAgo(ago(12), now)).toBe("atualizado há 12s");
    expect(formatUpdatedAgo(ago(59), now)).toBe("atualizado há 59s");
    expect(formatUpdatedAgo(ago(60), now)).toBe("atualizado há 1 min");
    expect(formatUpdatedAgo(ago(200), now)).toBe("atualizado há 3 min");
    expect(formatUpdatedAgo(ago(7300), now)).toBe("atualizado há 2 h");
  });

  it("handles no update yet", () => {
    expect(formatUpdatedAgo(null, now)).toBe("ainda não atualizado");
  });
});
