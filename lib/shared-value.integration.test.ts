import { randomUUID } from "node:crypto";

import { NextRequest } from "next/server";
import { afterAll, afterEach, describe, expect, it } from "vitest";

import { GET as readEnvio } from "@/app/api/campaigns/[id]/route";
import { createCampaignExecutor } from "@/lib/campaign-executor";
import { createCampaignIntake } from "@/lib/campaign-intake";
import { EVOLUTION_CAPABILITIES } from "@/lib/evolution-capabilities";
import { createVerifiedConnection, type MessageSender, type SendRequest } from "@/lib/message-sender";
import type { SendingCaps } from "@/lib/sending-caps";
import { FIXTURE_CREATED_BY, ensureFixtureSenderNumber, fixtureSenderNumbers } from "@/lib/test-support/campaign-fixtures";
import { createTestPrismaClient } from "@/lib/test-support/test-prisma";

// An Envio with a Shared Value, created and run on a real Postgres through the
// real intake and executor. Only the Messaging Provider is doubled, at the
// MessageSender seam, to capture what each Recipient is sent.
const prisma = createTestPrismaClient("shared-value");
const ROOMY: SendingCaps = { perCampaign: 1_000, perDay: 1_000_000 };
const templateIds: string[] = [];

async function createTemplate() {
  const template = await prisma.template.create({
    data: {
      name: `reuniao_${randomUUID().replace(/-/g, "").slice(0, 12)}`,
      body: "Olá, {{nome}}! Reunião de pais em {{data}} às {{horario}}.",
      variables: [
        { name: "nome", example: "Maria" },
        { name: "data", example: "15/12" },
        { name: "horario", example: "19h" },
      ],
      approvalStatus: "APPROVED",
    },
  });
  templateIds.push(template.id);
  return template.id;
}

function capturingSender() {
  const requests: SendRequest[] = [];
  const sender: MessageSender = {
    capabilities: { ...EVOLUTION_CAPABILITIES, pacing: { minGapSeconds: 0, maxGapSeconds: 0 }, typingIndicator: false },
    async assertConnection() {
      return createVerifiedConnection();
    },
    async send(request) {
      requests.push(request);
      const id = `3EB0${randomUUID().replace(/-/g, "").slice(0, 18).toUpperCase()}`;
      await request.recordSendAttempt(id);
      return id;
    },
  };
  return { sender, requests };
}

afterEach(async () => {
  await prisma.campaign.deleteMany({ where: { templateId: { in: templateIds } } });
  await prisma.template.deleteMany({ where: { id: { in: templateIds.splice(0) } } });
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe("an Envio with a Shared Value", () => {
  it("sends every Recipient the Shared Value, and the Envio detail names the Campos that used one", async () => {
    await ensureFixtureSenderNumber(prisma);
    const templateId = await createTemplate();
    const created = await createCampaignIntake({ database: prisma, caps: ROOMY, senderNumbers: fixtureSenderNumbers(prisma) }).createEnvio({
      name: "Reunião de pais",
      createdBy: FIXTURE_CREATED_BY,
      templateId,
      // The Planilha has no date or time column.
      rows: [
        { Telefone: "11987650101", Nome: "Ana" },
        { Telefone: "11987650102", Nome: "Bruno" },
      ],
      phoneColumn: "Telefone",
      columnMapping: { nome: "Nome" },
      sharedValues: { data: "15/12", horario: "19h" },
    });
    if (!created.ok) throw new Error(`expected an Envio, got ${created.reason}`);
    const campaignId = created.campaign.id;

    const { sender, requests } = capturingSender();
    const executor = createCampaignExecutor({ database: prisma, sender });
    await executor.initializeCampaignExecution(campaignId, "shared-run");
    for (let step = 0; step < 10; step += 1) {
      const claim = await executor.claimNextCampaignMessage(campaignId, "shared-run");
      if (claim.state === "completed") break;
      if (claim.state === "claimed") await executor.sendClaimedCampaignMessage(claim.messageId);
    }

    expect(
      requests.map(({ recipient, text, template }) => [recipient, text, template?.values]).sort(),
    ).toEqual([
      ["5511987650101", "Olá, Ana! Reunião de pais em 15/12 às 19h.", { nome: "Ana", data: "15/12", horario: "19h" }],
      ["5511987650102", "Olá, Bruno! Reunião de pais em 15/12 às 19h.", { nome: "Bruno", data: "15/12", horario: "19h" }],
    ]);
    expect(await prisma.campaign.findUniqueOrThrow({ where: { id: campaignId } })).toMatchObject({ status: "COMPLETED", sentCount: 2 });

    const response = await readEnvio(new NextRequest(`http://localhost/api/campaigns/${campaignId}`), {
      params: Promise.resolve({ id: campaignId }),
    });
    const body = await response.json();
    expect(body.data.sharedValues).toEqual({ data: "15/12", horario: "19h" });
  });
});
