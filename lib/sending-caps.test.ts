import { CampaignStatus } from "@prisma/client";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  checkSendingCaps,
  evaluateSendingCaps,
  getSendingCaps,
  readDailyBudgetSnapshot,
  readRemainingDailyBudget,
  readSendingCapUsage,
  type SendingCapPrisma,
  type SendingCapUsage,
} from "@/lib/sending-caps";

const caps = { perCampaign: 10, perDay: 30 };
// A provider with no limits of its own, so the caps under test are the only limit.
const capabilities = { dailyMaximum: null, warmUp: null };

// A fresh start: nothing sent yet, nothing else running.
function usage(overrides: Partial<SendingCapUsage> = {}): SendingCapUsage {
  const recipientCount = overrides.recipientCount ?? 5;
  return {
    recipientCount,
    unsentCount: recipientCount,
    sentToday: 0,
    inFlightElsewhere: 0,
    ...overrides,
  };
}

describe("evaluateSendingCaps", () => {
  it("allows when recipientCount is under the per-campaign cap and under the daily cap", () => {
    expect(evaluateSendingCaps({ ...usage(), caps })).toEqual({ allowed: true });
  });

  it("allows when recipientCount is exactly equal to the per-campaign cap", () => {
    expect(
      evaluateSendingCaps({ ...usage({ recipientCount: 10 }), caps }),
    ).toEqual({ allowed: true });
  });

  it("blocks when recipientCount exceeds the per-campaign cap", () => {
    const result = evaluateSendingCaps({ ...usage({ recipientCount: 11 }), caps });

    expect(result.allowed).toBe(false);
    if (!result.allowed) {
      expect(result.reason).toBe("per_campaign_cap");
      expect(result.message).toContain("10");
      expect(result.message).toContain("11");
    }
  });

  it("allows when sent today + unsent is under the daily cap", () => {
    expect(
      evaluateSendingCaps({ ...usage({ sentToday: 10 }), caps }),
    ).toEqual({ allowed: true });
  });

  it("allows when sent today + unsent is exactly equal to the daily cap", () => {
    expect(
      evaluateSendingCaps({
        ...usage({ recipientCount: 10, sentToday: 20 }),
        caps,
      }),
    ).toEqual({ allowed: true });
  });

  it("blocks when sent today + unsent exceeds the daily cap", () => {
    const result = evaluateSendingCaps({
      ...usage({ recipientCount: 10, sentToday: 25 }),
      caps,
    });

    expect(result.allowed).toBe(false);
    if (!result.allowed) {
      expect(result.reason).toBe("daily_cap");
    }
  });

  it("counts Messages other running campaigns have yet to send against the daily cap", () => {
    const result = evaluateSendingCaps({
      ...usage({ recipientCount: 10, sentToday: 5, inFlightElsewhere: 20 }),
      caps,
    });

    expect(result.allowed).toBe(false);
    if (!result.allowed) {
      expect(result.message).toBe(
        "Demo limit: at most 30 messages can be sent per day. 5 already went out today and 20 more are queued in other running campaigns, so this campaign's 10 recipients would exceed the daily cap. Try again tomorrow.",
      );
    }
  });

  it("on resume, adds only the unsent remainder to the day's sends", () => {
    // 10 recipients, 6 of them already sent today before pausing.
    const resume = usage({ recipientCount: 10, unsentCount: 4, sentToday: 26 });

    expect(evaluateSendingCaps({ ...resume, caps })).toEqual({ allowed: true });

    const result = evaluateSendingCaps({ ...resume, sentToday: 27, caps });
    expect(result.allowed).toBe(false);
    if (!result.allowed) {
      expect(result.message).toBe(
        "Demo limit: at most 30 messages can be sent per day. 27 already went out today, so this campaign's 4 remaining recipients would exceed the daily cap. Try again tomorrow.",
      );
    }
  });

  it("checks the per-campaign cap first when both caps would fail", () => {
    const result = evaluateSendingCaps({
      ...usage({ recipientCount: 11, sentToday: 25 }),
      caps,
    });

    expect(result.allowed).toBe(false);
    if (!result.allowed) {
      expect(result.reason).toBe("per_campaign_cap");
    }
  });

  it("includes cap number and counts in the per_campaign_cap message", () => {
    const result = evaluateSendingCaps({ ...usage({ recipientCount: 15 }), caps });

    expect(result.allowed).toBe(false);
    if (!result.allowed) {
      expect(result.message).toBe(
        "Demo limit: campaigns are capped at 10 recipients. This campaign has 15. Trim the recipient list to run it.",
      );
    }
  });

  it("keeps the fresh-start daily_cap message unchanged", () => {
    const result = evaluateSendingCaps({
      ...usage({ recipientCount: 10, sentToday: 25 }),
      caps,
    });

    expect(result.allowed).toBe(false);
    if (!result.allowed) {
      expect(result.message).toBe(
        "Demo limit: at most 30 messages can be sent per day. 25 already went out today, so this campaign's 10 recipients would exceed the daily cap. Try again tomorrow.",
      );
    }
  });
});

// In-memory stand-in for prisma.message.count that honours the filters the
// cap reader uses, so these tests pin what gets counted, not how it's queried.
type FakeMessage = {
  campaignId: string;
  createdAt: Date;
  sentAt: Date | null;
  status?: string;
};

function fakePrisma(
  messages: FakeMessage[],
  campaignStatuses: Record<string, CampaignStatus>,
): SendingCapPrisma {
  return {
    senderNumber: { findFirst: async () => null },
    warmUp: { findUnique: async () => null },
    message: {
      async count({ where }) {
        const { campaignId, sentAt, campaign, status } = where;
        return messages.filter((message) => {
          if (typeof campaignId === "string" && message.campaignId !== campaignId) {
            return false;
          }
          if (
            typeof campaignId === "object" &&
            message.campaignId === campaignId.not
          ) {
            return false;
          }
          if (sentAt === null && message.sentAt !== null) {
            return false;
          }
          if (sentAt && (message.sentAt === null || message.sentAt < sentAt.gte)) {
            return false;
          }
          if (status && message.status === status.not) {
            return false;
          }
          if (campaign && campaignStatuses[message.campaignId] !== campaign.status) {
            return false;
          }
          return true;
        }).length;
      },
    },
  };
}

function repeat(count: number, message: FakeMessage): FakeMessage[] {
  return Array.from({ length: count }, () => ({ ...message }));
}

const now = new Date(2026, 8, 29, 15, 0, 0);
const earlierToday = new Date(2026, 8, 29, 9, 0, 0);
const yesterday = new Date(2026, 8, 28, 15, 0, 0);

describe("readSendingCapUsage", () => {
  it("counts Messages sent today, not Messages created today", async () => {
    const prisma = fakePrisma(
      [
        // Large draft created today and never started: must not count.
        ...repeat(25, { campaignId: "draft", createdAt: earlierToday, sentAt: null }),
        // Created yesterday, genuinely sent today: must count.
        ...repeat(7, { campaignId: "old", createdAt: yesterday, sentAt: earlierToday }),
        // Sent yesterday: must not count.
        ...repeat(4, { campaignId: "old", createdAt: yesterday, sentAt: yesterday }),
        ...repeat(3, { campaignId: "target", createdAt: earlierToday, sentAt: null }),
      ],
      {
        draft: CampaignStatus.DRAFT,
        old: CampaignStatus.COMPLETED,
        target: CampaignStatus.DRAFT,
      },
    );

    await expect(readSendingCapUsage(prisma, "target", now)).resolves.toEqual({
      recipientCount: 3,
      unsentCount: 3,
      sentToday: 7,
      inFlightElsewhere: 0,
    });
  });

  it("counts a paused campaign's own sends today and only its unsent remainder", async () => {
    const prisma = fakePrisma(
      [
        ...repeat(6, { campaignId: "paused", createdAt: yesterday, sentAt: earlierToday }),
        ...repeat(4, { campaignId: "paused", createdAt: yesterday, sentAt: null }),
      ],
      { paused: CampaignStatus.PAUSED },
    );

    await expect(readSendingCapUsage(prisma, "paused", now)).resolves.toEqual({
      recipientCount: 10,
      unsentCount: 4,
      sentToday: 6,
      inFlightElsewhere: 0,
    });
  });

  it("counts unsent Messages of other running campaigns as in flight", async () => {
    const prisma = fakePrisma(
      [
        ...repeat(2, { campaignId: "running", createdAt: yesterday, sentAt: earlierToday }),
        ...repeat(5, { campaignId: "running", createdAt: yesterday, sentAt: null }),
        ...repeat(9, { campaignId: "paused", createdAt: yesterday, sentAt: null }),
        ...repeat(1, { campaignId: "target", createdAt: yesterday, sentAt: null }),
      ],
      {
        running: CampaignStatus.RUNNING,
        paused: CampaignStatus.PAUSED,
        target: CampaignStatus.DRAFT,
      },
    );

    const result = await readSendingCapUsage(prisma, "target", now);

    expect(result.sentToday).toBe(2);
    expect(result.inFlightElsewhere).toBe(5);
  });
});

describe("checkSendingCaps", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("does not let pause and resume push a campaign past the daily cap", async () => {
    // A 10-recipient campaign sent 8 today, then paused. Other campaigns sent
    // 21 today. Resuming would send 2 more: 29 + 2 = 31 > 30.
    const prisma = fakePrisma(
      [
        ...repeat(8, { campaignId: "paused", createdAt: yesterday, sentAt: earlierToday }),
        ...repeat(2, { campaignId: "paused", createdAt: yesterday, sentAt: null }),
        ...repeat(21, { campaignId: "other", createdAt: yesterday, sentAt: earlierToday }),
      ],
      { paused: CampaignStatus.PAUSED, other: CampaignStatus.COMPLETED },
    );

    const result = await checkSendingCaps(prisma, "paused", { caps, capabilities, now });

    expect(result.allowed).toBe(false);
    if (!result.allowed) {
      expect(result.reason).toBe("daily_cap");
    }
  });

  it("lets a paused campaign resume when its remainder fits today's budget", async () => {
    const prisma = fakePrisma(
      [
        ...repeat(8, { campaignId: "paused", createdAt: yesterday, sentAt: earlierToday }),
        ...repeat(2, { campaignId: "paused", createdAt: yesterday, sentAt: null }),
        ...repeat(20, { campaignId: "other", createdAt: yesterday, sentAt: earlierToday }),
      ],
      { paused: CampaignStatus.PAUSED, other: CampaignStatus.COMPLETED },
    );

    await expect(
      checkSendingCaps(prisma, "paused", { caps, capabilities, now }),
    ).resolves.toEqual({ allowed: true });
  });

  it("reads caps from the environment when none are passed", async () => {
    vi.stubEnv("CAMPAIGN_RECIPIENT_CAP", "2");
    const prisma = fakePrisma(
      repeat(3, { campaignId: "target", createdAt: now, sentAt: null }),
      { target: CampaignStatus.DRAFT },
    );

    const result = await checkSendingCaps(prisma, "target", { capabilities, now });

    expect(result.allowed).toBe(false);
    if (!result.allowed) {
      expect(result.reason).toBe("per_campaign_cap");
    }
  });
});

describe("getSendingCaps", () => {
  it("returns defaults when env vars are absent", () => {
    const caps = getSendingCaps({});

    expect(caps).toEqual({ perCampaign: 60, perDay: 200 });
  });

  it("returns overrides from env", () => {
    const caps = getSendingCaps({
      CAMPAIGN_RECIPIENT_CAP: "25",
      DAILY_SEND_CAP: "100",
    });

    expect(caps).toEqual({ perCampaign: 25, perDay: 100 });
  });

  it("falls back to defaults for a non-numeric CAMPAIGN_RECIPIENT_CAP", () => {
    const caps = getSendingCaps({ CAMPAIGN_RECIPIENT_CAP: "abc" });

    expect(caps.perCampaign).toBe(60);
  });

  it("falls back to defaults for a negative DAILY_SEND_CAP", () => {
    const caps = getSendingCaps({ DAILY_SEND_CAP: "-1" });

    expect(caps.perDay).toBe(200);
  });

  it("falls back to defaults for a non-integer value", () => {
    const caps = getSendingCaps({ CAMPAIGN_RECIPIENT_CAP: "1.5" });

    expect(caps.perCampaign).toBe(60);
  });

  it("falls back to defaults for an empty string value", () => {
    const caps = getSendingCaps({ CAMPAIGN_RECIPIENT_CAP: "", DAILY_SEND_CAP: "" });

    expect(caps).toEqual({ perCampaign: 60, perDay: 200 });
  });
});

describe("readDailyBudgetSnapshot", () => {
  it("computes dailyLimit, sentToday, inFlight, and remainingToday in one pass", async () => {
    const prisma = fakePrisma(
      [
        ...repeat(7, { campaignId: "running", createdAt: yesterday, sentAt: earlierToday }),
        ...repeat(4, { campaignId: "running", createdAt: yesterday, sentAt: null, status: "PENDING" }),
        ...repeat(2, { campaignId: "running", createdAt: yesterday, sentAt: null, status: "SKIPPED" }),
        ...repeat(5, { campaignId: "paused", createdAt: yesterday, sentAt: null, status: "PENDING" }),
        ...repeat(6, { campaignId: "old", createdAt: yesterday, sentAt: yesterday }),
      ],
      {
        running: CampaignStatus.RUNNING,
        paused: CampaignStatus.PAUSED,
        old: CampaignStatus.COMPLETED,
      },
    );
    const countSpy = vi.spyOn(prisma.message, "count");

    const snapshot = await readDailyBudgetSnapshot(prisma, { caps, capabilities, now });

    expect(snapshot).toEqual({
      dailyLimit: { limit: 30, ceiling: 30, warmUp: null },
      sentToday: 7,
      inFlight: 4,
      remainingToday: 19,
    });
    // One count for sentToday and one count for inFlight.
    expect(countSpy).toHaveBeenCalledTimes(2);
    await expect(readRemainingDailyBudget(prisma, { caps, capabilities, now })).resolves.toBe(19);
  });

  it("clamps remainingToday at zero when sentToday + inFlight exceeds the daily limit", async () => {
    const prisma = fakePrisma(
      [
        ...repeat(25, { campaignId: "running", createdAt: yesterday, sentAt: earlierToday }),
        ...repeat(10, { campaignId: "running", createdAt: yesterday, sentAt: null, status: "PENDING" }),
      ],
      { running: CampaignStatus.RUNNING },
    );

    const snapshot = await readDailyBudgetSnapshot(prisma, { caps, capabilities, now });

    expect(snapshot.sentToday).toBe(25);
    expect(snapshot.inFlight).toBe(10);
    expect(snapshot.remainingToday).toBe(0);
  });
});
