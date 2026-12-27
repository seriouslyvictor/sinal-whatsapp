import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { EVOLUTION_CAPABILITIES } from "@/lib/evolution-capabilities";
import { readDailyLimit, readRemainingDailyBudget } from "@/lib/sending-caps";
import { ensureFixtureSenderNumber } from "@/lib/test-support/campaign-fixtures";
import { createTestPrismaClient } from "@/lib/test-support/test-prisma";

const prisma = createTestPrismaClient("daily-limit");

const PHONE = "5511987654300"; // the fixture Sender Number's phone
const NOW = new Date(2026, 9, 20, 12); // day 5 when the Warm-up started on 16 Oct
const caps = { perCampaign: 1_000, perDay: 200 };

beforeAll(async () => {
  await ensureFixtureSenderNumber(prisma);
});

beforeEach(async () => {
  await prisma.warmUp.deleteMany({ where: { phone: PHONE } });
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe("the daily limit in force, read from the database", () => {
  it("caps the day at the Warm-up's figure for a phone on day 5", async () => {
    await prisma.warmUp.create({ data: { phone: PHONE, startedAt: new Date(2026, 9, 16, 9) } });

    const result = await readDailyLimit(prisma, { caps, capabilities: EVOLUTION_CAPABILITIES, now: NOW });

    expect(result).toMatchObject({ ceiling: 100, limit: 50, warmUp: { perDay: 50 } });
    expect(result.warmUp?.endsOn).toEqual(new Date(2026, 9, 29));
  });

  it("applies the provider's maximum when the phone declined the Warm-up", async () => {
    await prisma.warmUp.create({ data: { phone: PHONE, startedAt: null } });

    const result = await readDailyLimit(prisma, { caps, capabilities: EVOLUTION_CAPABILITIES, now: NOW });

    expect(result).toEqual({ ceiling: 100, limit: 100, warmUp: null });
  });

  it("applies the provider's maximum when the phone has no Warm-up row", async () => {
    expect((await readDailyLimit(prisma, { caps, capabilities: EVOLUTION_CAPABILITIES, now: NOW })).limit).toBe(100);
  });

  it("shrinks the remaining budget to the Warm-up's figure", async () => {
    await prisma.warmUp.create({ data: { phone: PHONE, startedAt: new Date(2026, 9, 16, 9) } });
    const remaining = await readRemainingDailyBudget(prisma, { caps, capabilities: EVOLUTION_CAPABILITIES, now: NOW });
    expect(remaining).toBeLessThanOrEqual(50);
  });
});
