import { describe, expect, it } from "vitest";

import { describeEnvioDuration, estimateEnvioMinutes, pickGapSeconds } from "@/lib/pacing";

const pacing = { minGapSeconds: 20, maxGapSeconds: 40 };

describe("pickGapSeconds", () => {
  it("returns the minimum when the draw is 0 and the maximum when it is just under 1", () => {
    expect(pickGapSeconds(pacing, () => 0)).toBe(20);
    expect(pickGapSeconds(pacing, () => 0.999999)).toBe(40);
  });

  it("stays within the range, in whole seconds, across many draws", () => {
    for (let i = 0; i < 500; i++) {
      const gap = pickGapSeconds(pacing);
      expect(Number.isInteger(gap)).toBe(true);
      expect(gap).toBeGreaterThanOrEqual(20);
      expect(gap).toBeLessThanOrEqual(40);
    }
  });

  it("returns the single value of a degenerate range", () => {
    expect(pickGapSeconds({ minGapSeconds: 5, maxGapSeconds: 5 }, () => 0.7)).toBe(5);
  });
});

describe("estimateEnvioMinutes", () => {
  it("is sends times the average gap, rounded up to whole minutes", () => {
    expect(estimateEnvioMinutes(pacing, 100)).toBe(50);
    expect(estimateEnvioMinutes(pacing, 11)).toBe(6);
  });

  it("is at least 1 minute", () => {
    expect(estimateEnvioMinutes(pacing, 1)).toBe(1);
    expect(estimateEnvioMinutes({ minGapSeconds: 1, maxGapSeconds: 1 }, 3)).toBe(1);
  });

  it("has no estimate for zero Recipients", () => {
    expect(estimateEnvioMinutes(pacing, 0)).toBeNull();
  });
});

describe("describeEnvioDuration", () => {
  it("says nothing when there is nothing to send", () => {
    expect(describeEnvioDuration(pacing, 0)).toBeNull();
  });

  it("uses the singular for one minute", () => {
    expect(describeEnvioDuration(pacing, 1)).toBe("Este Envio leva cerca de 1 minuto");
  });

  it("uses minutes below an hour", () => {
    expect(describeEnvioDuration(pacing, 100)).toBe("Este Envio leva cerca de 50 minutos");
  });

  it("switches to hours from 60 minutes", () => {
    expect(describeEnvioDuration(pacing, 120)).toBe("Este Envio leva cerca de 1 h");
    expect(describeEnvioDuration(pacing, 160)).toBe("Este Envio leva cerca de 1 h 20 min");
    expect(describeEnvioDuration(pacing, 240)).toBe("Este Envio leva cerca de 2 h");
  });
});
