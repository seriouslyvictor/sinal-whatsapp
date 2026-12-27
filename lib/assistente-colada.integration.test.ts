import { randomUUID } from "node:crypto";

import { NextRequest } from "next/server";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { POST as prepare } from "@/app/api/campaigns/prepare/route";
import { checkReadRecipients } from "@/lib/assistant-colada-tools";
import { coladaAsTable, coladaForTurn, editColadaCell, NO_COLADA_CORRECTIONS, readPastedText } from "@/lib/assistente-colada";
import { planilhaHandoff } from "@/lib/assistente-planilha";
import { handoffStart } from "@/lib/envio-handoff";
import { sendPreparationInput } from "@/lib/envio-wizard-view";
import { EVOLUTION_CAPABILITIES } from "@/lib/evolution-capabilities";
import { createVerifiedConnection, type MessageSender } from "@/lib/message-sender";
import { getTemplates } from "@/lib/templates";
import { createTestPrismaClient } from "@/lib/test-support/test-prisma";
import type { PrepareResponse } from "@/types/envio";

// a list pasted in the chat, read by the real parser first, the lines it
// left read by the model (its read_recipients arguments are the only fake,
// checked by the real tool check), edited by the Operator, then handed to
// Novo envio and run through Confira's real prepare route on a real Postgres.
// Only the Messaging Provider is doubled: the route reads its capabilities and never sends.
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

const prisma = createTestPrismaClient("assistente-colada");
const templateIds: string[] = [];
const BLOCKED = "11987650303";

async function createModelo() {
  const template = await prisma.template.create({
    data: {
      name: `reuniao_${randomUUID().replace(/-/g, "").slice(0, 12)}`,
      body: "Olá, {{nome}}! Reunião da turma {{turma}} em {{data}}.",
      variables: [
        { name: "nome", example: "Maria" },
        { name: "turma", example: "3A" },
        { name: "data", example: "15/12" },
      ],
      approvalStatus: "APPROVED",
    },
  });
  templateIds.push(template.id);
  return template;
}

beforeEach(async () => {
  await prisma.blocklist.upsert({
    where: { phone: `55${BLOCKED}` },
    create: { phone: `55${BLOCKED}`, source: "MANUAL" },
    update: {},
  });
});

afterEach(async () => {
  await prisma.template.deleteMany({ where: { id: { in: templateIds.splice(0) } } });
  await prisma.blocklist.deleteMany({ where: { phone: `55${BLOCKED}` } });
});

afterAll(async () => {
  await prisma.$disconnect();
});

async function confira(templateId: string, handoff: ReturnType<typeof planilhaHandoff>) {
  const start = handoffStart(handoff, await getTemplates().listTemplates());
  expect(start.notice).toBeNull();
  expect(start.step).toBe(3);
  const response = await prepare(
    new NextRequest("http://localhost/api/campaigns/prepare", {
      method: "POST",
      body: JSON.stringify(sendPreparationInput(templateId, start.planilha!)),
    }),
  );
  expect(response.status).toBe(200);
  const body = (await response.json()) as PrepareResponse;
  if (!body.success) throw new Error(body.error);
  return body.data;
}

describe("a list pasted in the chat", () => {
  it("reaches Confira with the parser's rows, the model's checked rows and the Operator's edits, and Confira's checks run on it", async () => {
    const template = await createModelo();
    const campos = ["nome", "turma", "data"];
    const sharedValues = { data: "15/11" };
    const pasted = [
      "Ana Souza 11 98765-0101",
      "João Silva 11 98712-4410 (3A), Maria (mãe do Pedro) 11 91234-5678 3B",
      `Carla Dias: ${BLOCKED} - turma 3A`,
      "ligar depois",
    ].join("\n");

    // The real parser reads Ana; the other lines are left for the model.
    const read = readPastedText(pasted, campos, sharedValues);
    if (!read.ok) throw new Error(read.problema);
    const forModel = coladaForTurn(read, template.id, "attach");
    expect(forModel?.linhas).toHaveLength(3);
    expect(JSON.stringify(forModel)).not.toContain("98765-0101");

    // The model's answer, checked: Maria's phone comes back with a digit swapped and is dropped.
    const answer = checkReadRecipients(
      {
        destinatarios: [
          { linhas: [1], nome: "João Silva", telefone: "11 98712-4410", campos: [{ campo: "turma", valor: "3A" }] },
          { linhas: [1], nome: "Maria", telefone: "11 91234-5687", campos: [{ campo: "turma", valor: "3B" }] },
          { linhas: [2], nome: "Carla Dias", telefone: BLOCKED, campos: [{ campo: "turma", valor: "3A" }] },
        ],
        naoLidas: [3],
      },
      { linhas: forModel!.linhas, campos: forModel!.campos },
      new Set(),
    );
    if (!answer.ok) throw new Error(answer.problema);
    expect(answer.faltam).toEqual([]);

    const table = coladaAsTable(read, [answer.leitura], NO_COLADA_CORRECTIONS, campos, { pending: false });
    expect(table.lidasPeloAssistente).toEqual([false, true, true]);
    expect(table.naoLidas).toEqual([
      "João Silva 11 98712-4410 (3A), Maria (mãe do Pedro) 11 91234-5678 3B",
      "ligar depois",
    ]);

    // The Operator fills Ana's turma in the table; the edit is what reaches Confira.
    const corrections = editColadaCell(NO_COLADA_CORRECTIONS, table, 0, "turma", "3C");
    const edited = coladaAsTable(read, [answer.leitura], corrections, campos, { pending: false });

    const prepared = await confira(template.id, planilhaHandoff(template.id, sharedValues, edited.planilha));

    expect(prepared.counts).toEqual({ total: 3, ready: 2, problems: 1 });
    expect(prepared.previews.map((p) => p.renderedText)).toEqual([
      "Olá, Ana Souza! Reunião da turma 3C em 15/11.",
      "Olá, João Silva! Reunião da turma 3A em 15/11.",
    ]);
    expect(prepared.problems[0]).toMatchObject({ rowIndex: 2, reason: "BLOCKLISTED" });
  });

  it("that the parser reads completely makes no model call and still reaches Confira", async () => {
    const template = await createModelo();
    const read = readPastedText("Ana Souza 11 98765-0101\nBruno Lima 21 99876-0202", ["nome", "data"], { data: "15/11" });
    if (!read.ok) throw new Error(read.problema);

    expect(coladaForTurn(read, template.id, "attach")).toBeNull();
    const table = coladaAsTable(read, [], NO_COLADA_CORRECTIONS, ["nome", "data"], { pending: false });
    const handoff = planilhaHandoff(template.id, { data: "15/11", turma: "3A" }, table.planilha);
    const prepared = await confira(template.id, handoff);
    expect(prepared.counts).toEqual({ total: 2, ready: 2, problems: 0 });
  });
});
