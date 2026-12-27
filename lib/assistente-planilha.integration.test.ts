// @vitest-environment happy-dom
// The parser reads the upload with the browser's FileReader, as in the chat.
import { randomUUID } from "node:crypto";

import * as ExcelJS from "exceljs";
import { NextRequest } from "next/server";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { POST as prepare } from "@/app/api/campaigns/prepare/route";
import { checkColumnMatching } from "@/lib/assistant-planilha-tools";
import {
  applyColumnMatching,
  editCell,
  matchingGaps,
  NO_EDITS,
  planilhaForModel,
  planilhaHandoff,
  readPlanilha,
} from "@/lib/assistente-planilha";
import { handoffStart } from "@/lib/envio-handoff";
import { sendPreparationInput } from "@/lib/envio-wizard-view";
import { EVOLUTION_CAPABILITIES } from "@/lib/evolution-capabilities";
import { createVerifiedConnection, type MessageSender } from "@/lib/message-sender";
import { getTemplates } from "@/lib/templates";
import { createTestPrismaClient } from "@/lib/test-support/test-prisma";
import { parseXLSXFile } from "@/lib/xlsx-parser";
import type { PrepareResponse } from "@/types/envio";

// a Planilha uploaded in the chat, read by the real parser, matched by
// the existing matcher and the model's checked set_column_matching, edited by
// the Operator, then handed to Novo envio and run through Confira's real
// prepare route on a real Postgres. Only the Messaging Provider is doubled:
// the route reads its capabilities and never sends.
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

const prisma = createTestPrismaClient("assistente-planilha");
const templateIds: string[] = [];
const BLOCKED = "11987650303";

async function workbook(rows: (string | number)[][]): Promise<File> {
  const book = new ExcelJS.Workbook();
  const sheet = book.addWorksheet("Turma");
  rows.forEach((row) => sheet.addRow(row));
  return new File([await book.xlsx.writeBuffer()], "turma-3a.xlsx", {
    type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  });
}

async function createModelo() {
  const template = await prisma.template.create({
    data: {
      name: `reuniao_${randomUUID().replace(/-/g, "").slice(0, 12)}`,
      body: "Olá, {{responsavel}}! Reunião da turma {{turma}} em {{data}}.",
      variables: [
        { name: "responsavel", example: "Maria" },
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

describe("a Planilha uploaded in the chat", () => {
  it("reaches Confira with the model's matching and the Operator's edits, and Confira's checks run on it", async () => {
    const template = await createModelo();
    const campos = ["responsavel", "turma", "data"];
    const file = await workbook([
      ["Mãe ou pai", "Zap", "Turma"],
      ["Ana Souza", "11987650101", "3A"],
      ["Bruno Lima", "123", "3A"],
      ["Carla Dias", BLOCKED, "3A"],
    ]);

    // The real parser reads it; the existing matcher finds Turma and the phone.
    const parsed = await parseXLSXFile(file);
    expect(parsed.error).toBeUndefined();
    const read = readPlanilha(file.name, parsed.headers, parsed.data, campos);
    const sharedValues = { data: "15/11" };
    const gaps = matchingGaps(read, campos, sharedValues);
    expect(gaps).toEqual({ campos: ["responsavel"], phone: false });

    // The model sees only headers and masked sample rows, and its matching is checked.
    const forModel = planilhaForModel(read, template.id, gaps);
    expect(JSON.stringify(forModel)).not.toContain("11987650101");
    const answer = checkColumnMatching(
      { colunaTelefone: "", campos: [{ campo: "responsavel", coluna: "Mãe ou pai" }] },
      { headers: forModel.headers, campos },
    );
    if (!answer.ok) throw new Error(answer.problema);

    // The Operator fixes Bruno's phone in the table.
    const matched = applyColumnMatching(read, answer.combinacao, NO_EDITS);
    const edited = editCell(matched, 1, "Zap", "21998760202");

    const start = handoffStart(
      planilhaHandoff(template.id, sharedValues, edited),
      await getTemplates().listTemplates(),
    );
    expect(start.notice).toBeNull();
    expect(start.step).toBe(3);

    const response = await prepare(
      new NextRequest("http://localhost/api/campaigns/prepare", {
        method: "POST",
        body: JSON.stringify(sendPreparationInput(template.id, start.planilha!)),
      }),
    );
    const body = (await response.json()) as PrepareResponse;

    expect(response.status).toBe(200);
    if (!body.success) throw new Error(body.error);
    expect(body.data.counts).toEqual({ total: 3, ready: 2, problems: 1 });
    expect(body.data.previews.map((p) => p.renderedText)).toEqual([
      "Olá, Ana Souza! Reunião da turma 3A em 15/11.",
      "Olá, Bruno Lima! Reunião da turma 3A em 15/11.",
    ]);
    expect(body.data.problems[0]).toMatchObject({ rowIndex: 2, reason: "BLOCKLISTED" });
  });

  it("whose columns all match by name needs no model call and still reaches Confira", async () => {
    const template = await createModelo();
    const campos = ["responsavel", "turma", "data"];
    const parsed = await parseXLSXFile(
      new File(["Responsável;Celular;Turma\r\nAna Souza;(11) 98765-0101;3A\r\n"], "turma.csv", { type: "text/csv" }),
    );
    const read = readPlanilha("turma.csv", parsed.headers, parsed.data, campos);

    expect(matchingGaps(read, campos, { data: "15/11" })).toEqual({ campos: [], phone: false });
    const start = handoffStart(planilhaHandoff(template.id, { data: "15/11" }, read), await getTemplates().listTemplates());
    expect(start.step).toBe(3);
  });
});
