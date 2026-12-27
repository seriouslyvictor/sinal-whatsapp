import { MessageStatus } from "@prisma/client";
import { NextRequest } from "next/server";
import { afterAll, describe, expect, it } from "vitest";

import { DELETE, GET } from "@/app/api/campaigns/[id]/route";
import { GET as GET_CONFIRA } from "@/app/api/campaigns/[id]/confira/route";
import { getCampaignQueue } from "@/lib/campaign-queue";
import { ENVIO_PREVIEW_COUNT } from "@/lib/envio-tracking-view";
import { getPrisma } from "@/lib/prisma";
import {
  ensureFixtureSenderNumber,
  ensureFixtureTemplateId,
  FIXTURE_CREATED_BY,
} from "@/lib/test-support/campaign-fixtures";
import type { TrackingResponse } from "@/types/envio-tracking";

// Runs against a real, migrated Postgres, like CI.
const databaseUrl = process.env.DATABASE_URL ?? "";
const databaseName = databaseUrl ? new URL(databaseUrl).pathname.slice(1) : "";
if (!/test/i.test(databaseName)) {
  throw new Error(`campaign route integration tests need DATABASE_URL pointing at a test database (got "${databaseName}")`);
}

const prisma = getPrisma();
const campaignIds: string[] = [];

async function seedEnvio(statuses: MessageStatus[]) {
  const campaign = await prisma.campaign.create({
    data: {
      name: "Preview test",
      senderNumberId: await ensureFixtureSenderNumber(prisma),
      senderPhone: "5511987654300",
      templateId: await ensureFixtureTemplateId(prisma),
      createdBy: FIXTURE_CREATED_BY,
      totalContacts: statuses.length,
    },
  });
  campaignIds.push(campaign.id);
  for (const [index, status] of statuses.entries()) {
    await prisma.message.create({
      data: {
        campaignId: campaign.id,
        phone: `55119876544${String(index).padStart(2, "0")}`,
        name: `Contato ${index}`,
        status,
        renderedMessage: `Olá Contato ${index}`,
        createdAt: new Date(Date.UTC(2026, 0, 1, 0, 0, index)),
      },
    });
  }
  return campaign.id;
}

async function track(id: string): Promise<TrackingResponse> {
  const request = new NextRequest(`http://localhost/api/campaigns/${id}?includeMessages=true&messagePage=2&messageLimit=2`);
  const response = await GET(request, { params: Promise.resolve({ id }) });
  return (await response.json()) as TrackingResponse;
}

afterAll(async () => {
  await prisma.campaign.deleteMany({ where: { id: { in: campaignIds } } });
});

describe("GET /api/campaigns/[id] previews", () => {
  it("returns the first Recipients' messages in order, without skipped ones, whatever page the table is on", async () => {
    const id = await seedEnvio([
      MessageStatus.SKIPPED,
      MessageStatus.PENDING,
      MessageStatus.SENT,
      MessageStatus.PENDING,
      MessageStatus.FAILED,
      MessageStatus.PENDING,
      MessageStatus.PENDING,
    ]);

    const { data } = await track(id);

    expect(data.previews).toHaveLength(ENVIO_PREVIEW_COUNT);
    expect(data.previews.map((preview) => preview.text)).toEqual([
      "Olá Contato 1",
      "Olá Contato 2",
      "Olá Contato 3",
      "Olá Contato 4",
      "Olá Contato 5",
    ]);
    expect(data.previews[0]).toMatchObject({ phone: "5511987654401", name: "Contato 1" });
  });

  it("returns every message when the Envio has fewer Recipients than the pager shows", async () => {
    const id = await seedEnvio([MessageStatus.PENDING, MessageStatus.PENDING]);

    const { data } = await track(id);

    expect(data.previews.map((preview) => preview.text)).toEqual(["Olá Contato 0", "Olá Contato 1"]);
  });
});

describe("GET /api/campaigns/[id] Limite de envio", () => {
  it("tells a Rascunho what is left of today's Limite de envio, for its send confirmation", async () => {
    const id = await seedEnvio([MessageStatus.PENDING]);

    const { data } = await track(id);

    expect(typeof data.remainingToday).toBe("number");
    expect(data.remainingToday).toBeGreaterThanOrEqual(0);
  });

  it("leaves it out once the Envio can no longer be sent from its page", async () => {
    const id = await seedEnvio([MessageStatus.DELIVERED]);
    await prisma.campaign.update({ where: { id }, data: { status: "COMPLETED" } });

    const { data } = await track(id);

    expect(data.remainingToday).toBeNull();
  });
});

describe("DELETE /api/campaigns/[id] on a Rascunho (Descartar rascunho)", () => {
  async function discard(id: string) {
    return DELETE(new NextRequest(`http://localhost/api/campaigns/${id}`, { method: "DELETE" }), { params: Promise.resolve({ id }) });
  }

  it("leaves no Envio, Mensagens or queue entries behind", async () => {
    const id = await seedEnvio([MessageStatus.PENDING, MessageStatus.PENDING, MessageStatus.PENDING]);

    const response = await discard(id);

    expect(response.status).toBe(200);
    expect(await prisma.campaign.findUnique({ where: { id } })).toBeNull();
    expect(await prisma.message.count({ where: { campaignId: id } })).toBe(0);
    const jobs = await getCampaignQueue().getJobs(["waiting", "delayed", "active", "paused", "prioritized", "completed", "failed"]);
    expect(jobs.filter((job) => job.data.campaignId === id)).toEqual([]);
  });

  it("refuses an Envio that is running, and keeps it with its Mensagens", async () => {
    const id = await seedEnvio([MessageStatus.PENDING]);
    await prisma.campaign.update({ where: { id }, data: { status: "RUNNING" } });

    const response = await discard(id);

    expect(response.status).toBe(400);
    expect(await prisma.message.count({ where: { campaignId: id } })).toBe(1);
  });
});

describe("GET /api/campaigns/[id]/confira (Voltar ao Confira)", () => {
  async function confira(id: string) {
    const response = await GET_CONFIRA(new NextRequest(`http://localhost/api/campaigns/${id}/confira`), { params: Promise.resolve({ id }) });
    return { status: response.status, body: (await response.json()) as { data?: { name: string; handoff: { replacesDraftId: string; planilha: { rows: Record<string, string>[]; phoneColumn: string; columnMapping: Record<string, string> } } } } };
  }

  it("hands a Rascunho's Destinatários back as a Planilha, to be replaced when sent", async () => {
    const id = await seedEnvio([MessageStatus.PENDING, MessageStatus.PENDING]);
    await prisma.message.updateMany({ where: { campaignId: id }, data: { customData: { nome: "Maria" } } });

    const { status, body } = await confira(id);

    expect(status).toBe(200);
    expect(body.data?.handoff.replacesDraftId).toBe(id);
    expect(body.data?.handoff.planilha.columnMapping).toEqual({ nome: "nome" });
    expect(body.data?.handoff.planilha.rows.map((row) => row.nome)).toEqual(["Maria", "Maria"]);
    expect(body.data?.handoff.planilha.rows[0]?.[body.data.handoff.planilha.phoneColumn]).toBe("5511987654400");
  });

  it("refuses an Envio that is no longer a Rascunho", async () => {
    const id = await seedEnvio([MessageStatus.DELIVERED]);
    await prisma.campaign.update({ where: { id }, data: { status: "COMPLETED" } });

    expect((await confira(id)).status).toBe(409);
  });
});

describe("GET /api/campaigns/[id] failures", () => {
  it("counts a Falhou Envio's failed Mensagens by whether a retry can work", async () => {
    const id = await seedEnvio([MessageStatus.FAILED, MessageStatus.FAILED, MessageStatus.FAILED, MessageStatus.SENT]);
    await prisma.campaign.update({ where: { id }, data: { status: "FAILED" } });
    const failed = await prisma.message.findMany({ where: { campaignId: id, status: MessageStatus.FAILED }, orderBy: { createdAt: "asc" } });
    await prisma.message.update({ where: { id: failed[1].id }, data: { recipientUnreachable: true } });
    await prisma.message.update({ where: { id: failed[2].id }, data: { sendAttemptedAt: new Date(), messageId: null } });

    const body = await track(id);

    expect(body.data.failures).toEqual({ retryable: 1, unreachable: 1, unconfirmed: 1 });
  });

  it("reports no failure breakdown for an Envio that has not failed", async () => {
    const id = await seedEnvio([MessageStatus.FAILED]);
    expect((await track(id)).data.failures).toBeNull();
  });
});
