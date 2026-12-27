import { EVOLUTION_CAPABILITIES } from "@/lib/evolution-capabilities";
import { randomUUID } from "node:crypto";

import { PrismaPg } from "@prisma/adapter-pg";
import { CampaignStatus, PrismaClient } from "@prisma/client";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";

import { createCampaignIntake } from "@/lib/campaign-intake";
import { MessageSenderConnectionError } from "@/lib/message-sender";
import { matchColumnsToCampos } from "@/lib/column-matching";
import { createSendPreparation } from "@/lib/send-preparation";
import type { SendingCaps } from "@/lib/sending-caps";
import { SHARED_VALUE_MAX_LENGTH } from "@/lib/shared-value";
import { fakePng } from "@/lib/test-support/image-fixtures";
import { FIXTURE_CREATED_BY, ensureFixtureSenderNumber, fixtureSenderNumbers } from "@/lib/test-support/campaign-fixtures";
import { assertTestDatabaseUrl, createTestPrismaClient } from "@/lib/test-support/test-prisma";
import type { ContactRow } from "@/types/envio";

// Runs against a real, migrated Postgres, like CI.
const prisma = createTestPrismaClient("campaign-intake");

const ROOMY: SendingCaps = { perCampaign: 1_000, perDay: 1_000_000 };
const BLOCKED = "5511987650001";

let templateId = "";
const templateIds: string[] = [];
const blocklistPhones: string[] = [];

async function createTemplate(approvalStatus: "APPROVED" | "PENDING" = "APPROVED") {
  const template = await prisma.template.create({
    data: {
      name: `intake_${randomUUID().replace(/-/g, "").slice(0, 12)}`,
      body: "Olá, {{nome}}! Sua aula é em {{data_aula}}.",
      variables: [
        { name: "nome", example: "Maria" },
        { name: "data_aula", example: "12/10" },
      ],
      approvalStatus,
    },
  });
  templateIds.push(template.id);
  return template.id;
}

function preparer(caps: SendingCaps = ROOMY) {
  return createSendPreparation({ database: prisma, caps });
}

function intake(caps: SendingCaps = ROOMY) {
  return createCampaignIntake({ database: prisma, caps, senderNumbers: fixtureSenderNumbers(prisma) });
}

function row(n: number, overrides: ContactRow = {}): ContactRow {
  return {
    Celular: `1198765${String(1000 + n)}`,
    "Nome do aluno": `Aluno ${n}`,
    "Data da aula": "12/10",
    ...overrides,
  };
}

const HEADERS = ["Celular", "Nome do aluno", "Data da aula"];
const MAPPING = { nome: "Nome do aluno", data_aula: "Data da aula" };

function input(rows: ContactRow[], overrides: Record<string, unknown> = {}) {
  return { templateId, rows, phoneColumn: "Celular", columnMapping: MAPPING, ...overrides };
}

function request(rows: ContactRow[]) {
  return { ...input(rows), name: "Aula de 12/10", createdBy: FIXTURE_CREATED_BY };
}

beforeEach(async () => {
  await ensureFixtureSenderNumber(prisma);
  templateId = await createTemplate();
  await prisma.blocklist.create({ data: { phone: BLOCKED, reason: "teste" } });
  blocklistPhones.push(BLOCKED);
});

afterEach(async () => {
  // Messages cascade with their Campaign.
  await prisma.campaign.deleteMany({ where: { templateId: { in: templateIds } } });
  await prisma.template.deleteMany({ where: { id: { in: templateIds.splice(0) } } });
  await prisma.blocklist.deleteMany({ where: { phone: { in: blocklistPhones.splice(0) } } });
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe("send preparation against the database", () => {
  it("reports each problem reason in row order", async () => {
    const rows = [
      row(1),
      row(2, { Celular: "123" }),
      row(1, { "Nome do aluno": "Repetido" }),
      row(9, { Celular: BLOCKED }),
      row(3, { "Data da aula": " " }),
      row(4),
    ];

    const result = await preparer().prepare(input(rows));

    expect(result.problems.map((p) => [p.rowIndex, p.reason])).toEqual([
      [1, "INVALID_PHONE"],
      [2, "DUPLICATE"],
      [3, "BLOCKLISTED"],
      [4, "MISSING_VARIABLE_VALUE"],
    ]);
    expect(result.problems[3].missingVariables).toEqual(["data_aula"]);
    expect(result.ready.map((r) => r.rowIndex)).toEqual([0, 5]);
  });

  it("asks the provider only about as many numbers as the Envio can send, and lists those without WhatsApp as problems", async () => {
    const checked: string[][] = [];
    const preparation = createSendPreparation({
      database: prisma,
      caps: { perCampaign: 2, perDay: 1_000_000 },
      findWithoutWhatsApp: async (phones) => {
        checked.push([...phones]);
        return new Set(["5511987651002"]);
      },
    });

    const result = await preparation.prepare(input([row(1), row(2), row(3), row(4, { Celular: "123" })]));

    // The cap is 2, so only the first two valid numbers are looked up; a third row moves up unchecked.
    expect(checked).toEqual([["5511987651001", "5511987651002"]]);
    expect(result.problems.map((p) => [p.rowIndex, p.reason, p.message])).toEqual([
      [1, "NO_WHATSAPP", "Este número não tem WhatsApp"],
      [3, "INVALID_PHONE", expect.any(String)],
    ]);
    expect(result.ready.map((r) => r.rowIndex)).toEqual([0, 2]);
  });

  it("says nothing about WhatsApp when the provider can't check", async () => {
    const preparation = createSendPreparation({
      database: prisma,
      caps: ROOMY,
      findWithoutWhatsApp: async () => {
        throw new MessageSenderConnectionError("O Número de envio não está conectado.");
      },
    });

    const result = await preparation.prepare(input([row(1), row(2)]));

    expect(result.problems).toEqual([]);
    expect(result.ready).toHaveLength(2);
  });

  it("flags rows beyond the per-Campaign Sending Cap", async () => {
    const result = await preparer({ perCampaign: 1, perDay: 1_000_000 }).prepare(
      input([row(1), row(2)]),
    );

    expect(result.ready).toHaveLength(1);
    expect(result.problems).toEqual([
      expect.objectContaining({ rowIndex: 1, reason: "OVER_SENDING_CAP" }),
    ]);
  });

  it("counts today's sent and in-flight messages against the daily budget", async () => {
    // The database may hold other sends today; measure what is already used.
    // The provider caps the day at its own maximum, whatever DAILY_SEND_CAP says.
    const before = await preparer({ perCampaign: 60, perDay: 1_000_000 }).prepare(input([]));
    const alreadyUsed = EVOLUTION_CAPABILITIES.dailyMaximum! - before.sendingCap.remainingToday;
    const campaign = await prisma.campaign.create({
      data: {
        name: "Budget",
        templateId,
        createdBy: FIXTURE_CREATED_BY,
        status: CampaignStatus.RUNNING,
      },
    });
    await prisma.message.createMany({
      data: [
        { campaignId: campaign.id, phone: "5511987659001", sentAt: new Date(), status: "SENT" },
        { campaignId: campaign.id, phone: "5511987659002" },
      ],
    });

    const result = await preparer({ perCampaign: 60, perDay: alreadyUsed + 3 }).prepare(
      input([row(1), row(2)]),
    );

    expect(result.sendingCap).toEqual({ perCampaign: 60, remainingToday: 1 });
    expect(result.ready).toHaveLength(1);
    expect(result.problems[0].reason).toBe("OVER_SENDING_CAP");
  });

  it("refuses a Shared Value with a line break or past the maximum length", async () => {
    await expect(
      preparer().prepare(input([row(1)], { sharedValues: { data_aula: "dia 15\nàs 19h" } })),
    ).rejects.toMatchObject({ code: "invalid_shared_value", message: "Campo data_aula: Escreva em uma linha só, sem quebra de linha" });
    await expect(
      preparer().prepare(input([row(1)], { sharedValues: { data_aula: "a".repeat(SHARED_VALUE_MAX_LENGTH + 1) } })),
    ).rejects.toMatchObject({ code: "invalid_shared_value" });
  });

  it("refuses a blank Shared Value instead of falling back to the column", async () => {
    await expect(preparer().prepare(input([row(1)], { sharedValues: { data_aula: " " } }))).rejects.toMatchObject({
      code: "invalid_shared_value",
      message: "Campo data_aula: Escreva um valor",
    });
  });

  it("refuses a Template that is not approved", async () => {
    const pending = await createTemplate("PENDING");

    await expect(preparer().prepare(input([row(1)], { templateId: pending }))).rejects.toMatchObject(
      { code: "template_not_approved" },
    );
  });

  it("omits image_data from PostgreSQL queries during prepare and createEnvio for an image-bearing Template", async () => {
    const imageTemplate = await prisma.template.create({
      data: {
        name: `intake_img_${randomUUID().replace(/-/g, "").slice(0, 12)}`,
        body: "Olá, {{nome}}! Sua aula é em {{data_aula}}.",
        variables: [
          { name: "nome", example: "Maria" },
          { name: "data_aula", example: "12/10" },
        ],
        approvalStatus: "APPROVED",
        imageData: Buffer.from(fakePng().bytes),
        imageType: "image/png",
      },
    });
    templateIds.push(imageTemplate.id);

    const connectionString = assertTestDatabaseUrl(process.env.DATABASE_URL, "campaign-intake-sql");
    const observed = new PrismaClient({
      adapter: new PrismaPg({ connectionString }),
      log: [{ emit: "event", level: "query" }],
    });
    const queries: string[] = [];
    observed.$on("query", (event) => {
      queries.push(event.query);
    });

    try {
      const prepared = await createSendPreparation({ database: observed, caps: ROOMY }).prepare(
        input([row(1)], { templateId: imageTemplate.id }),
      );
      expect(prepared.ready).toHaveLength(1);

      const created = await createCampaignIntake({
        database: observed,
        caps: ROOMY,
        senderNumbers: fixtureSenderNumbers(observed),
      }).createEnvio({ ...request([row(1)]), templateId: imageTemplate.id });
      expect(created.ok).toBe(true);

      const templateQueries = queries.filter((sql) => sql.includes('"templates"'));
      expect(templateQueries.length).toBeGreaterThanOrEqual(2);
      expect(templateQueries.some((sql) => sql.includes("image_data"))).toBe(false);
    } finally {
      await observed.$disconnect();
    }
  });
});

describe("createEnvio", () => {
  it("refuses a disconnected Número de envio without storing an Envio", async () => {
    const disconnected = createCampaignIntake({ database: prisma, caps: ROOMY, senderNumbers: fixtureSenderNumbers(prisma, false) });
    expect(await disconnected.createEnvio(request([row(1)]))).toMatchObject({ ok: false, reason: "number_not_ready" });
    expect(await prisma.campaign.count({ where: { templateId } })).toBe(0);
  });
  it("stores a DRAFT Envio whose Messages equal the previewed texts", async () => {
    // Column names differ from the Campos; auto-matching bridges them.
    const mapping = matchColumnsToCampos(["nome", "data_aula"], HEADERS);
    expect(mapping).toEqual(MAPPING);
    const rows = [row(1), row(2), row(2, { "Nome do aluno": "Repetido" }), row(3, { Celular: "x" })];

    const preview = await preparer().prepare(input(rows, { columnMapping: mapping }));
    const result = await intake().createEnvio({ ...request(rows), columnMapping: mapping });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.preparation).toEqual(preview);

    const campaign = await prisma.campaign.findUniqueOrThrow({
      where: { id: result.campaign.id },
      include: { messages: true },
    });
    expect(campaign).toMatchObject({
      status: "DRAFT",
      templateId,
      createdBy: FIXTURE_CREATED_BY,
      phoneColumn: "Celular",
      columnMapping: mapping,
      totalContacts: 2,
    });
    const stored = campaign.messages.map((m) => [m.phone, m.renderedMessage]).sort();
    const previewed = preview.ready.map((r) => [r.phone, r.renderedText]).sort();
    expect(stored).toEqual(previewed);
    expect(stored[0][1]).toBe("Olá, Aluno 1! Sua aula é em 12/10.");
  });

  it("stores an Envio whose Shared Value fills its Campo in every Message, with no Planilha column", async () => {
    const rows = [row(1, { "Data da aula": "" }), row(2)];
    const shared = { columnMapping: { nome: "Nome do aluno" }, sharedValues: { data_aula: "15/12 às 19h" } };

    const preview = await preparer().prepare(input(rows, shared));
    const result = await intake().createEnvio({ ...request(rows), ...shared });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.preparation).toEqual(preview);
    const campaign = await prisma.campaign.findUniqueOrThrow({
      where: { id: result.campaign.id },
      include: { messages: { orderBy: { phone: "asc" } } },
    });
    expect(campaign).toMatchObject({ columnMapping: { nome: "Nome do aluno" }, sharedValues: { data_aula: "15/12 às 19h" } });
    expect(campaign.messages.map((m) => [m.renderedMessage, m.customData])).toEqual([
      ["Olá, Aluno 1! Sua aula é em 15/12 às 19h.", { nome: "Aluno 1", data_aula: "15/12 às 19h" }],
      ["Olá, Aluno 2! Sua aula é em 15/12 às 19h.", { nome: "Aluno 2", data_aula: "15/12 às 19h" }],
    ]);
  });

  it("stores no Shared Values for an Envio filled only from columns", async () => {
    const result = await intake().createEnvio(request([row(1)]));

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const campaign = await prisma.campaign.findUniqueOrThrow({ where: { id: result.campaign.id } });
    expect(campaign.sharedValues).toBeNull();
  });

  it("replaces the Rascunho it was reopened from at Confira, Mensagens included", async () => {
    const first = await intake().createEnvio(request([row(1), row(2)]));
    if (!first.ok) throw new Error("setup failed");

    const second = await intake().createEnvio({ ...request([row(1), row(2)]), replacesDraftId: first.campaign.id });

    expect(second.ok).toBe(true);
    expect(await prisma.campaign.findUnique({ where: { id: first.campaign.id } })).toBeNull();
    expect(await prisma.message.count({ where: { campaignId: first.campaign.id } })).toBe(0);
    if (second.ok) expect(await prisma.message.count({ where: { campaignId: second.campaign.id } })).toBe(2);
  });

  it("keeps the Rascunho when the new Envio is refused", async () => {
    const first = await intake().createEnvio(request([row(1)]));
    if (!first.ok) throw new Error("setup failed");

    const second = await intake().createEnvio({ ...request([row(1)]), sharedValues: { data_aula: "15/12\n19h" }, replacesDraftId: first.campaign.id });

    expect(second.ok).toBe(false);
    expect(await prisma.campaign.findUnique({ where: { id: first.campaign.id } })).not.toBeNull();
  });

  it("refuses, and stores nothing, when a Shared Value has a line break", async () => {
    const result = await intake().createEnvio({ ...request([row(1)]), sharedValues: { data_aula: "15/12\n19h" } });

    expect(result).toMatchObject({ ok: false, reason: "invalid_shared_value" });
    expect(await prisma.campaign.count({ where: { templateId } })).toBe(0);
  });

  it("never stores a number the provider says has no WhatsApp", async () => {
    const withCheck = createCampaignIntake({
      database: prisma,
      caps: ROOMY,
      senderNumbers: fixtureSenderNumbers(prisma),
      findWithoutWhatsApp: async () => new Set(["5511987651002"]),
    });

    const result = await withCheck.createEnvio(request([row(1), row(2)]));

    expect(result).toMatchObject({ ok: true, campaign: { totalContacts: 1 } });
    if (!result.ok) return;
    const messages = await prisma.message.findMany({ where: { campaignId: result.campaign.id } });
    expect(messages.map((m) => m.phone)).toEqual(["5511987651001"]);
  });

  it("refuses, and stores nothing, when no row is ready", async () => {
    const result = await intake().createEnvio(
      request([row(1, { Celular: "x" }), row(9, { Celular: BLOCKED })]),
    );

    expect(result).toMatchObject({ ok: false, reason: "nothing_ready" });
    expect(await prisma.campaign.count({ where: { templateId } })).toBe(0);
  });

  it("refuses, and stores nothing, when the Planilha passes the Sending Cap", async () => {
    const result = await intake({ perCampaign: 1, perDay: 1_000_000 }).createEnvio(
      request([row(1), row(2)]),
    );

    expect(result).toMatchObject({ ok: false, reason: "over_sending_cap" });
    expect(await prisma.campaign.count({ where: { templateId } })).toBe(0);
  });

  it("refuses an unknown or unapproved Template", async () => {
    const pending = await createTemplate("PENDING");

    expect(await intake().createEnvio({ ...request([row(1)]), templateId: pending })).toMatchObject({
      ok: false,
      reason: "template_not_approved",
    });
    expect(
      await intake().createEnvio({ ...request([row(1)]), templateId: randomUUID() }),
    ).toMatchObject({ ok: false, reason: "template_not_found" });
  });

  it("refuses an excluded (archived) Template as not found", async () => {
    await prisma.template.update({ where: { id: templateId }, data: { archivedAt: new Date(), activeName: null } });

    expect(await intake().createEnvio(request([row(1)]))).toMatchObject({ ok: false, reason: "template_not_found" });
    expect(await prisma.campaign.count({ where: { templateId } })).toBe(0);
  });
});
