import { describe, expect, it } from "vitest";
import { dailyCapWarning, resolveDailyLimit, warmUpDay, type WarmUpSchedule } from "@/lib/daily-limit";

const SCHEDULE: WarmUpSchedule = [
  { throughDay: 3, perDay: 32 },
  { throughDay: 7, perDay: 50 },
  { throughDay: 14, perDay: 75 },
];
const capabilities = { dailyMaximum: 100, warmUp: SCHEDULE };
const started = new Date(2026, 9, 15, 18, 30); // day 1: 15 Oct, local

function on(dayOfOctober: number, hour = 12) {
  return new Date(2026, 9, dayOfOctober, hour);
}
function limitOn(dayOfOctober: number, configured = 200) {
  return resolveDailyLimit({ configured, capabilities, warmUpStartedAt: started, now: on(dayOfOctober) });
}

describe("warmUpDay", () => {
  it("counts local calendar days, not 24-hour spans", () => {
    expect(warmUpDay(started, new Date(2026, 9, 15, 23, 59))).toBe(1);
    expect(warmUpDay(started, new Date(2026, 9, 16, 0, 1))).toBe(2);
    expect(warmUpDay(new Date(2026, 9, 15, 0, 1), new Date(2026, 9, 15, 23, 59))).toBe(1);
  });
});

describe("resolveDailyLimit", () => {
  it("steps through the schedule at the day boundaries 3/4, 7/8 and 14/15", () => {
    expect([limitOn(17).limit, limitOn(18).limit]).toEqual([32, 50]);
    expect([limitOn(21).limit, limitOn(22).limit]).toEqual([50, 75]);
    expect([limitOn(28).limit, limitOn(29).limit]).toEqual([75, 100]);
  });

  it("reports the Warm-up's figure for today and the date it ends", () => {
    const result = limitOn(19);
    expect(result).toMatchObject({ ceiling: 100, limit: 50, warmUp: { perDay: 50 } });
    expect(result.warmUp?.endsOn).toEqual(new Date(2026, 9, 28));
  });

  it("has no Warm-up once the schedule is over", () => {
    expect(limitOn(29)).toEqual({ ceiling: 100, limit: 100, warmUp: null });
  });

  it("lets a configured cap below the Warm-up figure win", () => {
    expect(limitOn(15, 20)).toMatchObject({ ceiling: 20, limit: 20 });
  });

  it("lowers a configured cap to the provider's maximum", () => {
    expect(resolveDailyLimit({ configured: 200, capabilities, warmUpStartedAt: null, now: on(15) })).toEqual({ ceiling: 100, limit: 100, warmUp: null });
  });

  it("has no Warm-up when the phone declined it", () => {
    expect(resolveDailyLimit({ configured: 200, capabilities, warmUpStartedAt: null, now: on(15) }).warmUp).toBeNull();
  });

  it("applies the configured cap alone when the provider declares no maximum or schedule", () => {
    expect(resolveDailyLimit({ configured: 200, capabilities: { dailyMaximum: null, warmUp: null }, warmUpStartedAt: started, now: on(15) })).toEqual({ ceiling: 200, limit: 200, warmUp: null });
  });
});

describe("dailyCapWarning", () => {
  it("warns when an explicit DAILY_SEND_CAP is above the provider's maximum", () => {
    expect(dailyCapWarning({ DAILY_SEND_CAP: "200" }, 100)).toBe("DAILY_SEND_CAP=200 is above the messaging provider's daily maximum of 100; using 100.");
  });

  it("is silent when unset, empty, within the maximum, or the provider has none", () => {
    expect(dailyCapWarning({}, 100)).toBeNull();
    expect(dailyCapWarning({ DAILY_SEND_CAP: "" }, 100)).toBeNull();
    expect(dailyCapWarning({ DAILY_SEND_CAP: "100" }, 100)).toBeNull();
    expect(dailyCapWarning({ DAILY_SEND_CAP: "500" }, null)).toBeNull();
  });
});
