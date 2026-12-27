import { MessageStatus } from "@prisma/client";
import { NextRequest } from "next/server";
import { afterAll, describe, expect, it } from "vitest";

import { GET } from "@/app/api/campaigns/route";
import { getPrisma } from "@/lib/prisma";
import {
  ensureFixtureSenderNumber,
  ensureFixtureTemplateId,
  FIXTURE_CREATED_BY,
} from "@/lib/test-support/campaign-fixtures";
import type { Campaign } from "@/types/campaign";

// Runs against a real, migrated Postgres, like CI.
const databaseUrl = process.env.DATABASE_URL ?? "";
const databaseName = databaseUrl ? new URL(databaseUrl).pathname.slice(1) : "";
if (!/test/i.test(databaseName)) {
  throw new Error(`campaign list integration tests need DATABASE_URL pointing at a test database (got "${databaseName}")`);
}

const prisma = getPrisma();
const campaignIds: string[] = [];

afterAll(async () => {
  await prisma.campaign.deleteMany({ where: { id: { in: campaignIds } } });
});

describe("GET /api/campaigns", () => {
  it("returns each Envio's Mensagens per status, whatever its stored counters say", async () => {
    // Stored counters left at zero, as on an Envio whose counters drifted.
    const campaign = await prisma.campaign.create({
      data: {
        name: "List stats test",
        senderNumberId: await ensureFixtureSenderNumber(prisma),
        senderPhone: "5511987654300",
        templateId: await ensureFixtureTemplateId(prisma),
        createdBy: FIXTURE_CREATED_BY,
        status: "COMPLETED",
      },
    });
    campaignIds.push(campaign.id);
    const statuses = [MessageStatus.DELIVERED, MessageStatus.DELIVERED, MessageStatus.READ, MessageStatus.QUEUED];
    for (const [index, status] of statuses.entries()) {
      await prisma.message.create({
        data: {
          campaignId: campaign.id,
          phone: `55119876545${String(index).padStart(2, "0")}`,
          name: `Contato ${index}`,
          status,
          renderedMessage: `Olá Contato ${index}`,
        },
      });
    }

    const response = await GET(new NextRequest("http://localhost/api/campaigns?status=COMPLETED&limit=100"));
    const body = (await response.json()) as { data: Campaign[] };
    const listed = body.data.find((envio) => envio.id === campaign.id);

    expect(listed?.messageStats).toEqual({ DELIVERED: 2, READ: 1, QUEUED: 1 });
  });

  describe("grouping and pagination", () => {
    const NEEDS = ["DRAFT", "PENDING", "PAUSED", "FAILED"] as const;
    const HISTORY = ["RUNNING", "COMPLETED", "CANCELLED"] as const;
    const tag = `group-${Date.now()}`;
    const names: Record<string, string> = {};

    async function seed(): Promise<void> {
      const senderNumberId = await ensureFixtureSenderNumber(prisma);
      const templateId = await ensureFixtureTemplateId(prisma);
      // History first and older, so plain createdAt order would put it after the needs-action rows only by luck.
      const order = [...NEEDS.slice(0, 2), ...HISTORY, ...NEEDS.slice(2)];
      for (const [index, status] of order.entries()) {
        const campaign = await prisma.campaign.create({
          data: {
            name: `${tag}-${status}`,
            senderNumberId,
            senderPhone: "5511987654300",
            templateId,
            createdBy: FIXTURE_CREATED_BY,
            status,
            createdAt: new Date(Date.UTC(2026, 0, 1, 0, index)),
          },
        });
        campaignIds.push(campaign.id);
        names[campaign.id] = status;
      }
    }

    async function listPage(page: number, limit: number, status?: string): Promise<Campaign[]> {
      const query = `page=${page}&limit=${limit}${status ? `&status=${status}` : ""}`;
      const response = await GET(new NextRequest(`http://localhost/api/campaigns?${query}`));
      const body = (await response.json()) as { data: Campaign[] };
      return body.data.filter((envio) => envio.name.startsWith(tag));
    }

    it("puts needs-action Envios before the rest, and pages are slices of that order", async () => {
      await seed();
      // Other rows in the test database may sit between ours; compare relative order over a big page.
      const all = await listPage(1, 100);
      const statuses = all.map((envio) => envio.status as string);
      expect(statuses).toHaveLength(7);
      const firstHistory = statuses.findIndex((s) => (HISTORY as readonly string[]).includes(s));
      expect(statuses.slice(0, firstHistory).every((s) => (NEEDS as readonly string[]).includes(s))).toBe(true);
      expect(statuses.slice(firstHistory).every((s) => (HISTORY as readonly string[]).includes(s))).toBe(true);
      expect(statuses.slice(0, 4).sort()).toEqual([...NEEDS].sort());
    });

    it("keeps every needs-action Envio ahead of history across page boundaries", async () => {
      const response = await GET(new NextRequest("http://localhost/api/campaigns?page=1&limit=100"));
      const everything = ((await response.json()) as { data: Campaign[]; pagination: { total: number } });
      const needsFlags = everything.data.map((envio) => (NEEDS as readonly string[]).includes(envio.status));
      expect(needsFlags.lastIndexOf(true)).toBeLessThan(needsFlags.indexOf(false) === -1 ? Infinity : needsFlags.indexOf(false));

      // Walk with a tiny page size: the concatenation must equal the single big page, no gaps or repeats.
      const total = everything.pagination.total;
      if (total > 100) return;
      const walked: string[] = [];
      for (let page = 1; page <= Math.ceil(total / 3); page += 1) {
        const r = await GET(new NextRequest(`http://localhost/api/campaigns?page=${page}&limit=3`));
        walked.push(...((await r.json()) as { data: Campaign[] }).data.map((envio) => envio.id));
      }
      expect(walked).toEqual(everything.data.map((envio) => envio.id));
    });

    it("composes with the status filter", async () => {
      for (const status of [...NEEDS, ...HISTORY]) {
        const rows = await listPage(1, 100, status);
        expect(rows.map((envio) => envio.status)).toEqual([status]);
      }
    });
  });
});
