import { randomUUID } from "node:crypto";

import { NextRequest } from "next/server";
import { afterAll, afterEach, describe, expect, it } from "vitest";

import { GET as readEnvio } from "@/app/api/campaigns/[id]/route";
import { createCampaignIntake } from "@/lib/campaign-intake";
import type { SendingCaps } from "@/lib/sending-caps";
import { FIXTURE_CREATED_BY, ensureFixtureSenderNumber, fixtureSenderNumbers } from "@/lib/test-support/campaign-fixtures";
import { createTestPrismaClient } from "@/lib/test-support/test-prisma";

// An Envio opened from an Assistente handoff, created through the real
// intake on a real Postgres and read back through the Envio detail route.
const prisma = createTestPrismaClient("assistente-envio");
const ROOMY: SendingCaps = { perCampaign: 1_000, perDay: 1_000_000 };
const templateIds: string[] = [];

async function createTemplate() {
  const template = await prisma.template.create({
    data: {
      name: `reuniao_${randomUUID().replace(/-/g, "").slice(0, 12)}`,
      body: "Olá, {{nome}}! Reunião de pais em {{data}}.",
      variables: [
        { name: "nome", example: "Maria" },
        { name: "data", example: "15/12" },
      ],
      approvalStatus: "APPROVED",
    },
  });
  templateIds.push(template.id);
  return template.id;
}

async function createEnvio(preparedByAssistant?: boolean) {
  await ensureFixtureSenderNumber(prisma);
  const created = await createCampaignIntake({ database: prisma, caps: ROOMY, senderNumbers: fixtureSenderNumbers(prisma) }).createEnvio({
    name: "Reunião de pais",
    createdBy: FIXTURE_CREATED_BY,
    templateId: await createTemplate(),
    rows: [{ Telefone: "11987650101", Nome: "Ana" }],
    phoneColumn: "Telefone",
    columnMapping: { nome: "Nome" },
    sharedValues: { data: "15/11" },
    ...(preparedByAssistant !== undefined && { preparedByAssistant }),
  });
  if (!created.ok) throw new Error(`expected an Envio, got ${created.reason}`);
  return created.campaign.id;
}

async function detail(campaignId: string) {
  const response = await readEnvio(new NextRequest(`http://localhost/api/campaigns/${campaignId}`), {
    params: Promise.resolve({ id: campaignId }),
  });
  return (await response.json()).data;
}

afterEach(async () => {
  await prisma.campaign.deleteMany({ where: { templateId: { in: templateIds } } });
  await prisma.template.deleteMany({ where: { id: { in: templateIds.splice(0) } } });
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe("an Envio prepared by the Assistente", () => {
  it("is marked so, and the Envio detail reports it", async () => {
    const campaignId = await createEnvio(true);
    expect((await detail(campaignId)).preparedByAssistant).toBe(true);
  });

  it("is not marked when started by hand", async () => {
    const campaignId = await createEnvio();
    expect((await detail(campaignId)).preparedByAssistant).toBe(false);
  });
});
