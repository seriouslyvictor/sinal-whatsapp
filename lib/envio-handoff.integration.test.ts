import { randomUUID } from "node:crypto";

import { NextRequest } from "next/server";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";

import { POST as prepare } from "@/app/api/campaigns/prepare/route";
import { handoffStart } from "@/lib/envio-handoff";
import { sendPreparationInput } from "@/lib/envio-wizard-view";
import { EVOLUTION_CAPABILITIES } from "@/lib/evolution-capabilities";
import { createVerifiedConnection, type MessageSender } from "@/lib/message-sender";
import { getTemplates } from "@/lib/templates";
import { createTestPrismaClient } from "@/lib/test-support/test-prisma";
import type { PrepareResponse } from "@/types/envio";

// A handed-off Planilha goes from the step decision to Confira's real prepare
// route on a real Postgres. Only the Messaging Provider is doubled: the route
// reads its capabilities and never sends.
vi.mock("@/lib/messaging-provider", () => ({
  getMessageSender: (): MessageSender => ({
    capabilities: EVOLUTION_CAPABILITIES,
    async assertConnection() {
      return createVerifiedConnection();
    },
    // Every number has WhatsApp: the real adapter asks Evolution Go, which CI can't run.
    async findWithoutWhatsApp() {
      return new Set<string>();
    },
    async send() {
      throw new Error("prepare never sends");
    },
  }),
}));

const prisma = createTestPrismaClient("envio-handoff");
const templateIds: string[] = [];

afterEach(async () => {
  await prisma.template.deleteMany({ where: { id: { in: templateIds.splice(0) } } });
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe("a handed-off Planilha", () => {
  it("lands on Confira, and Confira's checks run on it through the real prepare route", async () => {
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
    // What Novo envio sees: the same active list GET /api/templates serves.
    const templates = await getTemplates().listTemplates();

    const start = handoffStart(
      {
        templateId: template.id,
        sharedValues: { data: "15/11", horario: "19h" },
        planilha: {
          fileName: "turma-3a.xlsx",
          headers: ["Nome", "Telefone"],
          rows: [
            { Nome: "Ana", Telefone: "11987650101" },
            { Nome: "Bruno", Telefone: "123" },
          ],
          phoneColumn: "Telefone",
          columnMapping: { nome: "Nome" },
        },
      },
      templates,
    );
    expect(start.step).toBe(3);
    expect(start.templateId).toBe(template.id);

    const response = await prepare(
      new NextRequest("http://localhost/api/campaigns/prepare", {
        method: "POST",
        body: JSON.stringify(sendPreparationInput(template.id, start.planilha!)),
      }),
    );
    const body = (await response.json()) as PrepareResponse;

    expect(response.status).toBe(200);
    if (!body.success) throw new Error(body.error);
    expect(body.data.counts).toEqual({ total: 2, ready: 1, problems: 1 });
    expect(body.data.previews[0].renderedText).toBe("Olá, Ana! Reunião de pais em 15/11 às 19h.");
    expect(body.data.problems[0]).toMatchObject({ rowIndex: 1, reason: "INVALID_PHONE" });
  });
});
