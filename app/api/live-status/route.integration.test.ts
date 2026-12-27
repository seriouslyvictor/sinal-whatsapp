import { CampaignStatus } from "@prisma/client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { GET } from "@/app/api/live-status/route";
import type { LiveState } from "@/components/app-shell/live-state";
import { getPrisma } from "@/lib/prisma";
import {
  ensureFixtureSenderNumber,
  ensureFixtureTemplateId,
  FIXTURE_CREATED_BY,
} from "@/lib/test-support/campaign-fixtures";
import { assertTestDatabaseUrl } from "@/lib/test-support/test-prisma";

assertTestDatabaseUrl(process.env.DATABASE_URL, "live-status route");

const prisma = getPrisma();
const FIXTURE_PHONE = "5511987654300";
const createdCampaignIds: string[] = [];

type PlanNode = {
  "Node Type": string;
  "Relation Name"?: string;
  "Index Name"?: string;
  Plans?: PlanNode[];
};

function collectPlanNodes(node: PlanNode): PlanNode[] {
  const nodes: PlanNode[] = [node];
  if (node.Plans) {
    for (const child of node.Plans) {
      nodes.push(...collectPlanNodes(child));
    }
  }
  return nodes;
}

function getPool() {
  const pool = globalThis.pgPool;
  if (!pool) {
    throw new Error("Expected globalThis.pgPool to be initialized by getPrisma()");
  }
  return pool;
}

async function captureSqlDuring<T>(fn: () => Promise<T>): Promise<{ result: T; queries: string[] }> {
  const pool = getPool();
  const originalQuery = pool.query.bind(pool);
  const queries: string[] = [];

  pool.query = ((...args: Parameters<typeof pool.query>) => {
    const first = args[0];
    const sql = typeof first === "string" ? first : (first as { text?: string })?.text ?? "";
    queries.push(sql);
    return originalQuery(...args);
  }) as typeof pool.query;

  try {
    const result = await fn();
    return { result, queries };
  } finally {
    pool.query = originalQuery;
  }
}

beforeAll(async () => {
  await ensureFixtureSenderNumber(prisma);
  await prisma.warmUp.upsert({
    where: { phone: FIXTURE_PHONE },
    create: { phone: FIXTURE_PHONE, startedAt: new Date(Date.now() - 4 * 86_400_000) },
    update: { startedAt: new Date(Date.now() - 4 * 86_400_000) },
  });
});

afterAll(async () => {
  if (createdCampaignIds.length > 0) {
    await prisma.campaign.deleteMany({ where: { id: { in: createdCampaignIds } } });
  }
  await prisma.warmUp.deleteMany({ where: { phone: FIXTURE_PHONE } });
});

describe("GET /api/live-status deduplication and Message index plans", () => {
  it("executes readDailyLimit once and counts sentAt >= startOfToday once per request", async () => {
    const senderNumberId = await ensureFixtureSenderNumber(prisma);
    const templateId = await ensureFixtureTemplateId(prisma);

    const running = await prisma.campaign.create({
      data: {
        name: "Live Status Dedup Running",
        senderNumberId,
        senderPhone: FIXTURE_PHONE,
        templateId,
        createdBy: FIXTURE_CREATED_BY,
        status: CampaignStatus.RUNNING,
        totalContacts: 8,
        sentCount: 3,
        skippedCount: 1,
      },
    });
    createdCampaignIds.push(running.id);

    const now = new Date();
    const sentTodayAt = new Date(now);
    sentTodayAt.setHours(0, 15, 0, 0);
    if (sentTodayAt > now) {
      sentTodayAt.setTime(now.getTime());
    }

    await prisma.message.createMany({
      data: [
        // 3 sent today
        { campaignId: running.id, phone: "5511911110001", status: "SENT", sentAt: sentTodayAt },
        { campaignId: running.id, phone: "5511911110002", status: "DELIVERED", sentAt: sentTodayAt },
        { campaignId: running.id, phone: "5511911110003", status: "READ", sentAt: sentTodayAt },
        // 4 pending in-flight
        { campaignId: running.id, phone: "5511911110004", status: "PENDING", sentAt: null },
        { campaignId: running.id, phone: "5511911110005", status: "PENDING", sentAt: null },
        { campaignId: running.id, phone: "5511911110006", status: "PENDING", sentAt: null },
        { campaignId: running.id, phone: "5511911110007", status: "PENDING", sentAt: null },
        // 1 skipped (must not count as in-flight)
        { campaignId: running.id, phone: "5511911110008", status: "SKIPPED", sentAt: null },
      ],
    });

    const { result: response, queries } = await captureSqlDuring(() => GET());
    expect(response.status).toBe(200);

    const payload = (await response.json()) as LiveState;
    expect(payload.envios.some((e) => e.id === running.id)).toBe(true);
    expect(payload.perDay).toBeGreaterThan(0);
    expect(payload.sentToday).toBeGreaterThanOrEqual(3);
    expect(payload.remainingToday).toBe(
      Math.max(0, payload.perDay - payload.sentToday - 4),
    );

    const sentAtRangeQueries = queries.filter(
      (sql) => sql.includes('"messages"') && sql.includes('"sent_at"') && sql.includes(">="),
    );
    const senderNumberLookups = queries.filter((sql) => sql.includes('"sender_numbers"'));
    const warmUpLookups = queries.filter((sql) => sql.includes('"warm_ups"'));

    expect(sentAtRangeQueries).toHaveLength(1);
    expect(senderNumberLookups).toHaveLength(1);
    expect(warmUpLookups).toHaveLength(1);
  });

  it("uses composite indexes on populated messages for sentAt range, dashboard stats GROUP BY, and inFlight counts", async () => {
    const senderNumberId = await ensureFixtureSenderNumber(prisma);
    const templateId = await ensureFixtureTemplateId(prisma);
    const pool = getPool();

    // Seed 5,000 historical messages across 10 completed campaigns so Postgres
    // planner statistics reflect a realistic populated messages table.
    for (let i = 0; i < 10; i++) {
      const completed = await prisma.campaign.create({
        data: {
          name: `Index Plan Historical ${i}`,
          senderNumberId,
          senderPhone: FIXTURE_PHONE,
          templateId,
          createdBy: FIXTURE_CREATED_BY,
          status: CampaignStatus.COMPLETED,
          totalContacts: 500,
          sentCount: 500,
        },
      });
      createdCampaignIds.push(completed.id);

      const daysAgo = (i % 15) + 1;
      await pool.query(
        `INSERT INTO messages (id, campaign_id, phone, status, sent_at, created_at)
         SELECT gen_random_uuid()::text, $1, '55116' || lpad(g::text, 8, '0'),
                (CASE WHEN g % 10 = 0 THEN 'FAILED' WHEN g % 3 = 0 THEN 'READ' WHEN g % 2 = 0 THEN 'DELIVERED' ELSE 'SENT' END)::"MessageStatus",
                NOW() - ($2 || ' days')::interval - (g || ' seconds')::interval,
                NOW() - ($2 || ' days')::interval
         FROM generate_series(1, 500) g`,
        [completed.id, daysAgo],
      );
    }

    await pool.query(`ANALYZE messages`);
    await pool.query(`ANALYZE campaigns`);

    const startOfToday = new Date();
    startOfToday.setHours(0, 0, 0, 0);
    const startOfYesterday = new Date(startOfToday);
    startOfYesterday.setDate(startOfYesterday.getDate() - 1);
    const endOfYesterday = new Date(startOfToday.getTime() - 1);

    // 1. sentAt >= startOfToday count
    const sentTodayPlan = await pool.query<{ "QUERY PLAN": [{ Plan: PlanNode }] }>(
      `EXPLAIN (ANALYZE, FORMAT JSON)
       SELECT COUNT(*) FROM "public"."messages" WHERE "sent_at" >= $1`,
      [startOfToday],
    );
    const sentTodayNodes = collectPlanNodes(sentTodayPlan.rows[0]["QUERY PLAN"][0].Plan);
    expect(
      sentTodayNodes.some(
        (n) =>
          n["Relation Name"] === "messages" &&
          n["Node Type"] === "Seq Scan",
      ),
    ).toBe(false);
    expect(
      sentTodayNodes.some(
        (n) =>
          n["Index Name"] === "messages_sent_at_status_idx" &&
          (n["Node Type"] === "Index Only Scan" ||
            n["Node Type"] === "Index Scan" ||
            n["Node Type"] === "Bitmap Index Scan"),
      ),
    ).toBe(true);

    // 2. dashboard/stats date-window GROUP BY status
    const dashboardPlan = await pool.query<{ "QUERY PLAN": [{ Plan: PlanNode }] }>(
      `EXPLAIN (ANALYZE, FORMAT JSON)
       SELECT COUNT("status"), "status"
       FROM "public"."messages"
       WHERE "sent_at" >= $1 AND "sent_at" <= $2
       GROUP BY "status"`,
      [startOfYesterday, endOfYesterday],
    );
    const dashboardNodes = collectPlanNodes(dashboardPlan.rows[0]["QUERY PLAN"][0].Plan);
    expect(
      dashboardNodes.some(
        (n) =>
          n["Relation Name"] === "messages" &&
          n["Node Type"] === "Seq Scan",
      ),
    ).toBe(false);
    expect(
      dashboardNodes.some(
        (n) =>
          n["Index Name"] === "messages_sent_at_status_idx" &&
          (n["Node Type"] === "Index Only Scan" ||
            n["Node Type"] === "Index Scan" ||
            n["Node Type"] === "Bitmap Index Scan"),
      ),
    ).toBe(true);

    // 3. inFlight campaign message count
    const inFlightPlan = await pool.query<{ "QUERY PLAN": [{ Plan: PlanNode }] }>(
      `EXPLAIN (ANALYZE, FORMAT JSON)
       SELECT COUNT(*) FROM "public"."messages" AS "m"
       WHERE "m"."sent_at" IS NULL
         AND "m"."status" <> 'SKIPPED'::"MessageStatus"
         AND EXISTS (
           SELECT 1 FROM "public"."campaigns" AS "c"
           WHERE "c"."id" = "m"."campaign_id"
             AND "c"."status" = 'RUNNING'::"CampaignStatus"
         )`,
    );
    const inFlightNodes = collectPlanNodes(inFlightPlan.rows[0]["QUERY PLAN"][0].Plan);
    expect(
      inFlightNodes.some(
        (n) =>
          n["Relation Name"] === "messages" &&
          n["Node Type"] === "Seq Scan",
      ),
    ).toBe(false);
    expect(
      inFlightNodes.some(
        (n) =>
          (n["Index Name"] === "messages_campaign_id_status_idx" ||
            n["Index Name"] === "messages_sent_at_status_idx") &&
          (n["Node Type"] === "Index Only Scan" ||
            n["Node Type"] === "Index Scan" ||
            n["Node Type"] === "Bitmap Index Scan"),
      ),
    ).toBe(true);

    // Confirm GET /api/live-status still executes zero duplicate queries on the populated dataset
    const { result: res, queries } = await captureSqlDuring(() => GET());
    expect(res.status).toBe(200);
    expect(
      queries.filter((sql) => sql.includes('"messages"') && sql.includes('"sent_at"') && sql.includes(">=")),
    ).toHaveLength(1);
    expect(queries.filter((sql) => sql.includes('"sender_numbers"'))).toHaveLength(1);
  });
});
