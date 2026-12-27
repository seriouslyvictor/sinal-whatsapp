import { describe, expect, it, vi } from "vitest";
import type { SenderNumber } from "@prisma/client";

import type { SenderConnectionAdapter } from "@/lib/sender-connection-adapter";
import { CHECKED_AT_FRESH_MS, createSenderNumbers, type SenderNumbersDependencies } from "@/lib/sender-numbers";

function storedSenderNumber(overrides: Partial<SenderNumber> = {}): SenderNumber {
  return {
    id: "institution",
    active: true,
    provider: "evolution",
    providerAccountId: "inst-1",
    credentials: {},
    phone: "5511987654300",
    requestedPhone: null,
    warmUpRequested: true,
    connected: true,
    checkedAt: new Date("2026-10-01T12:00:00.000Z"),
    challenge: null,
    generation: 2,
    requestId: null,
    method: "qr",
    retryAt: null,
    leaseId: null,
    leaseUntil: null,
    nextSendAt: null,
    createdAt: new Date("2026-10-01T10:00:00.000Z"),
    updatedAt: new Date("2026-10-01T12:00:00.000Z"),
    ...overrides,
  };
}

function createHarness(initialRow: SenderNumber, initialNow: Date) {
  let currentNow = initialNow;
  const senderNumberFindFirst = vi.fn(async () => initialRow);
  const senderNumberUpdateMany = vi.fn(async () => ({ count: 1 }));
  const warmUpCreateMany = vi.fn(async () => ({ count: 1 }));

  const database = {
    senderNumber: {
      findFirst: senderNumberFindFirst,
      updateMany: senderNumberUpdateMany,
    },
    campaign: { count: vi.fn(async () => 0) },
    warmUp: { createMany: warmUpCreateMany },
    $transaction: vi.fn(),
  } as unknown as SenderNumbersDependencies["database"];

  const inspectAdapter = vi.fn(async () => ({ connected: true, phone: "5511987654300" }));
  const adapter = {
    provider: "evolution",
    methods: ["qr", "phone_code"],
    inspect: inspectAdapter,
    exists: vi.fn(async () => true),
    setup: vi.fn(),
    begin: vi.fn(),
    readChallenge: vi.fn(),
    release: vi.fn(),
    readProfile: vi.fn(),
    updateProfile: vi.fn(),
    classifyFailure: vi.fn((err: unknown) => ({
      code: "unknown",
      message: String(err),
      origin: "unknown" as const,
      retryable: true,
    })),
  } as unknown as SenderConnectionAdapter;

  const numbers = createSenderNumbers({ database, adapter, now: () => currentNow });
  return {
    numbers,
    inspectAdapter,
    senderNumberUpdateMany,
    warmUpCreateMany,
    setNow: (next: Date) => {
      currentNow = next;
    },
  };
}

describe("createSenderNumbers.inspect write skipping", () => {
  it("skips senderNumber.updateMany and warmUp.createMany when connected state and phone are unchanged and checkedAt is fresh", async () => {
    const baseTime = new Date("2026-10-01T12:00:00.000Z");
    const row = storedSenderNumber({ connected: true, phone: "5511987654300", checkedAt: baseTime, challenge: null });
    const { numbers, senderNumberUpdateMany, warmUpCreateMany } = createHarness(
      row,
      new Date(baseTime.getTime() + CHECKED_AT_FRESH_MS - 1_000),
    );

    const view = await numbers.inspect();

    expect(view).toMatchObject({ state: "connected", ready: true, phone: "5511987654300" });
    expect(senderNumberUpdateMany).not.toHaveBeenCalled();
    expect(warmUpCreateMany).not.toHaveBeenCalled();
  });

  it("refreshes checkedAt via senderNumber.updateMany when stale, without repeating warmUp.createMany", async () => {
    const baseTime = new Date("2026-10-01T12:00:00.000Z");
    const row = storedSenderNumber({ connected: true, phone: "5511987654300", checkedAt: baseTime, challenge: null });
    const { numbers, senderNumberUpdateMany, warmUpCreateMany } = createHarness(
      row,
      new Date(baseTime.getTime() + CHECKED_AT_FRESH_MS + 1_000),
    );

    const view = await numbers.inspect();

    expect(view).toMatchObject({ state: "connected", ready: true, phone: "5511987654300" });
    expect(senderNumberUpdateMany).toHaveBeenCalledTimes(1);
    expect(warmUpCreateMany).not.toHaveBeenCalled();
  });

  it("writes both senderNumber.updateMany and warmUp.createMany when transitioning to connected", async () => {
    const baseTime = new Date("2026-10-01T12:00:00.000Z");
    const row = storedSenderNumber({ connected: false, phone: null, checkedAt: baseTime });
    const { numbers, senderNumberUpdateMany, warmUpCreateMany } = createHarness(
      row,
      new Date(baseTime.getTime() + 3_000),
    );

    const view = await numbers.inspect();

    expect(view).toMatchObject({ state: "connected", ready: true, phone: "5511987654300" });
    expect(senderNumberUpdateMany).toHaveBeenCalledTimes(1);
    expect(warmUpCreateMany).toHaveBeenCalledTimes(1);
  });

  it("writes both senderNumber.updateMany and warmUp.createMany when the connected phone changes", async () => {
    const baseTime = new Date("2026-10-01T12:00:00.000Z");
    const row = storedSenderNumber({ connected: true, phone: "5511900000000", checkedAt: baseTime });
    const { numbers, senderNumberUpdateMany, warmUpCreateMany } = createHarness(
      row,
      new Date(baseTime.getTime() + 3_000),
    );

    const view = await numbers.inspect();

    expect(view).toMatchObject({ state: "connected", ready: true, phone: "5511987654300" });
    expect(senderNumberUpdateMany).toHaveBeenCalledTimes(1);
    expect(warmUpCreateMany).toHaveBeenCalledTimes(1);
  });
});
