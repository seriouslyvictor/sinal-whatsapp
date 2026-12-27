import { randomUUID } from "node:crypto";

import type { CampaignStatus } from "@prisma/client";
import { afterAll, afterEach, describe, expect, it } from "vitest";

import { fakePng } from "@/lib/test-support/image-fixtures";
import { createTestPrismaClient } from "@/lib/test-support/test-prisma";
import { createTemplates } from "@/lib/templates";
import { DEMO_TEMPLATES, seedDemoTemplates } from "@/lib/template-seed";
import { validateTemplateDraft, type TemplateDraft } from "@/lib/template-rules";

// Runs against a real, migrated Postgres, like CI.
const prisma = createTestPrismaClient("templates");

const createdNames: string[] = [];

function draft(overrides: Partial<TemplateDraft> = {}): TemplateDraft {
  const name = `t_${randomUUID().replace(/-/g, "").slice(0, 12)}`;
  createdNames.push(name);
  return {
    name,
    body: "Olá, {{nome}}! Sua aula é em {{data}}.",
    variables: [
      { name: "nome", example: "Maria" },
      { name: "data", example: "12/10" },
    ],
    ...overrides,
  };
}

const createdCampaignIds: string[] = [];

/** An Envio of the Template, in the given status. */
function envioSending(templateId: string, status: CampaignStatus) {
  return prisma.campaign
    .create({ data: { name: `Envio ${randomUUID().slice(0, 8)}`, templateId, createdBy: "test", status } })
    .then((campaign) => {
      createdCampaignIds.push(campaign.id);
      return campaign;
    });
}

afterEach(async () => {
  await prisma.campaign.deleteMany({ where: { id: { in: createdCampaignIds.splice(0) } } });
  await prisma.template.deleteMany({ where: { name: { in: createdNames.splice(0) } } });
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe("createTemplate", () => {
  it("approves at once, marked simulated, when the app approves", async () => {
    const templates = createTemplates({ database: prisma, approvalMode: "simulated" });
    const result = await templates.createTemplate(draft());

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.template).toMatchObject({
      category: "UTILITY",
      topic: "AVISOS_GERAIS",
      approvalStatus: "APPROVED",
      approvalSimulated: true,
      variables: [
        { name: "nome", example: "Maria" },
        { name: "data", example: "12/10" },
      ],
    });
    const stored = await prisma.template.findUnique({ where: { id: result.template.id } });
    expect(stored?.approvalStatus).toBe("APPROVED");
  });

  it("stores the chosen Assunto", async () => {
    const templates = createTemplates({ database: prisma, approvalMode: "simulated" });
    const result = await templates.createTemplate(draft({ topic: "CADASTRO" }));

    expect(result.ok && result.template.topic).toBe("CADASTRO");
    if (!result.ok) return;
    const stored = await prisma.template.findUnique({ where: { id: result.template.id } });
    expect(stored?.topic).toBe("CADASTRO");
  });

  it("saves as pending when the provider approves", async () => {
    const templates = createTemplates({ database: prisma, approvalMode: "external" });
    const result = await templates.createTemplate(draft());

    expect(result.ok && result.template).toMatchObject({
      approvalStatus: "PENDING",
      approvalSimulated: false,
    });
  });

  it("does not save an invalid draft", async () => {
    const templates = createTemplates({ database: prisma, approvalMode: "simulated" });
    const invalid = draft({ body: "Olá, {{Nome}}!", variables: [{ name: "Nome", example: "x" }] });
    const result = await templates.createTemplate(invalid);

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.violations.length).toBeGreaterThan(0);
    expect(await prisma.template.count({ where: { name: invalid.name } })).toBe(0);
  });

  it("rejects a duplicate name with a violation on name", async () => {
    const templates = createTemplates({ database: prisma, approvalMode: "simulated" });
    const first = draft();
    expect((await templates.createTemplate(first)).ok).toBe(true);

    const second = await templates.createTemplate(first);
    expect(second.ok).toBe(false);
    if (second.ok) return;
    expect(second.violations).toMatchObject([{ field: "name", code: "name_taken" }]);
  });
});

describe("Template image", () => {
  const templates = createTemplates({ database: prisma, approvalMode: "simulated" });

  it("saves the image with the Template and says so, without the bytes", async () => {
    const image = fakePng(2048);
    const result = await templates.createTemplate(draft({ image }));

    expect(result.ok && result.template.hasImage).toBe(true);
    expect(JSON.stringify(result)).not.toContain("imageData");
    const listed = (await templates.listTemplates()).find((t) => result.ok && t.id === result.template.id);
    expect(listed).toMatchObject({ hasImage: true });
    expect(listed).not.toHaveProperty("imageData");
    expect(listed).not.toHaveProperty("image");
  });

  it("hands back the exact bytes and type for the authenticated app", async () => {
    const image = fakePng(2048);
    const result = await templates.createTemplate(draft({ image }));
    if (!result.ok) throw new Error("expected the Template to save");

    const fetched = await templates.getTemplateImage(result.template.id);

    expect(fetched?.contentType).toBe("image/png");
    expect(Buffer.from(fetched!.bytes).equals(Buffer.from(image.bytes))).toBe(true);
  });

  it("behaves as before without an image", async () => {
    const result = await templates.createTemplate(draft());
    if (!result.ok) throw new Error("expected the Template to save");

    expect(result.template.hasImage).toBe(false);
    expect(await templates.getTemplateImage(result.template.id)).toBeNull();
  });

  it("has no image for an unknown Template", async () => {
    expect(await templates.getTemplateImage(randomUUID())).toBeNull();
  });

  it("does not save a Template whose image breaks the rules", async () => {
    const invalid = draft({ image: { bytes: new Uint8Array([0x47, 0x49, 0x46, 0x38]), contentType: "image/gif" } });
    const result = await templates.createTemplate(invalid);

    expect(result).toMatchObject({ ok: false, violations: [{ field: "image", code: "image_type" }] });
    expect(await prisma.template.count({ where: { name: invalid.name } })).toBe(0);
  });
});

describe("listTemplates", () => {
  it("returns what was saved, ordered by name", async () => {
    const templates = createTemplates({ database: prisma, approvalMode: "simulated" });
    const b = draft({ name: `zz_b_${randomUUID().slice(0, 8)}` });
    const a = draft({ name: `zz_a_${randomUUID().slice(0, 8)}` });
    createdNames.push(a.name, b.name);
    await templates.createTemplate(b);
    await templates.createTemplate(a);

    const names = (await templates.listTemplates()).map((t) => t.name);
    expect(names).toContain(a.name);
    expect(names.indexOf(a.name)).toBeLessThan(names.indexOf(b.name));
  });
});

describe("updateTemplate", () => {
  const templates = createTemplates({ database: prisma, approvalMode: "simulated" });

  async function saved(overrides: Partial<TemplateDraft> = {}) {
    const result = await templates.createTemplate(draft(overrides));
    if (!result.ok) throw new Error("expected the Template to save");
    return result.template;
  }

  it("saves the new name, Assunto, text and Campos", async () => {
    const template = await saved();
    const edited = draft({
      topic: "FINANCEIRO",
      body: "Olá, {{nome}}! O boleto vence em {{vencimento}}.",
      variables: [
        { name: "nome", example: "Maria" },
        { name: "vencimento", example: "20/10" },
      ],
    });

    const result = await templates.updateTemplate(template.id, edited);

    expect(result).toMatchObject({
      ok: true,
      template: { id: template.id, name: edited.name, topic: "FINANCEIRO", body: edited.body, variables: edited.variables },
    });
    expect((await templates.listTemplates()).find((t) => t.id === template.id)).toMatchObject({ name: edited.name });
  });

  it("does not save an edit that breaks the rules", async () => {
    const template = await saved();

    const result = await templates.updateTemplate(template.id, { ...draft(), body: "Olá, {{Nome}}!", variables: [{ name: "Nome", example: "x" }] });

    expect(result.ok).toBe(false);
    expect((await prisma.template.findUnique({ where: { id: template.id } }))?.body).toBe(template.body);
  });

  it("refuses another active Template's name", async () => {
    const template = await saved();
    const other = await saved();

    const result = await templates.updateTemplate(template.id, draft({ name: other.name }));

    expect(result).toMatchObject({ ok: false, violations: [{ field: "name", code: "name_taken" }] });
  });

  it("keeps its own name when only the text changes", async () => {
    const template = await saved();

    const result = await templates.updateTemplate(template.id, draft({ name: template.name, body: "Olá, {{nome}}! Até {{data}}." }));

    expect(result.ok).toBe(true);
  });

  it.each(["DRAFT", "PENDING", "RUNNING", "PAUSED"] as const)(
    "refuses while an Envio using it is %s, since it still sends the image",
    async (status) => {
      const template = await saved();
      await envioSending(template.id, status);

      const result = await templates.updateTemplate(template.id, draft({ name: template.name, body: "Olá, {{nome}}! Mudou {{data}}." }));

      expect(result).toEqual({ ok: false, reason: "sending" });
      expect((await prisma.template.findUnique({ where: { id: template.id } }))?.body).toBe(template.body);
    },
  );

  it("allows the edit once its Envios are finished", async () => {
    const template = await saved();
    await envioSending(template.id, "COMPLETED");
    await envioSending(template.id, "CANCELLED");

    const result = await templates.updateTemplate(template.id, draft({ name: template.name, body: "Olá, {{nome}}! Mudou {{data}}." }));

    expect(result.ok).toBe(true);
  });

  it("replaces the image when a new one comes with the edit", async () => {
    const template = await saved({ image: fakePng(1024) });
    const replacement = fakePng(4096);

    const result = await templates.updateTemplate(template.id, draft({ name: template.name, image: replacement }));

    expect(result.ok && result.template.hasImage).toBe(true);
    const fetched = await templates.getTemplateImage(template.id);
    expect(Buffer.from(fetched!.bytes).equals(Buffer.from(replacement.bytes))).toBe(true);
  });

  it("keeps the image when the edit brings none", async () => {
    const image = fakePng(1024);
    const template = await saved({ image });

    await templates.updateTemplate(template.id, draft({ name: template.name }));

    const fetched = await templates.getTemplateImage(template.id);
    expect(Buffer.from(fetched!.bytes).equals(Buffer.from(image.bytes))).toBe(true);
  });

  it("takes the image off when asked to", async () => {
    const template = await saved({ image: fakePng(1024) });

    const result = await templates.updateTemplate(template.id, { ...draft({ name: template.name }), removeImage: true });

    expect(result.ok && result.template.hasImage).toBe(false);
    expect(await templates.getTemplateImage(template.id)).toBeNull();
  });

  it("says when there is no such Template, or it was excluded", async () => {
    const template = await saved();
    await envioSending(template.id, "COMPLETED");
    await templates.deleteTemplate(template.id);

    expect(await templates.updateTemplate(template.id, draft())).toEqual({ ok: false, reason: "not_found" });
    expect(await templates.updateTemplate(randomUUID(), draft())).toEqual({ ok: false, reason: "not_found" });
  });
});

describe("deleteTemplate", () => {
  const templates = createTemplates({ database: prisma, approvalMode: "simulated" });

  async function saved(overrides: Partial<TemplateDraft> = {}) {
    const result = await templates.createTemplate(draft(overrides));
    if (!result.ok) throw new Error("expected the Template to save");
    return result.template;
  }

  it("deletes for good a Template no Envio uses", async () => {
    const template = await saved();

    const result = await templates.deleteTemplate(template.id);

    expect(result).toEqual({ ok: true, outcome: "deleted" });
    expect((await templates.listTemplates()).map((t) => t.id)).not.toContain(template.id);
    expect(await prisma.template.count({ where: { id: template.id } })).toBe(0);
  });

  it("archives a Template an Envio used, keeping the Envio's history", async () => {
    const template = await saved();
    const campaign = await envioSending(template.id, "COMPLETED");

    const result = await templates.deleteTemplate(template.id);

    expect(result).toEqual({ ok: true, outcome: "archived" });
    expect((await templates.listTemplates()).map((t) => t.id)).not.toContain(template.id);
    const kept = await prisma.campaign.findUnique({ where: { id: campaign.id }, include: { template: true } });
    expect(kept?.template.name).toBe(template.name);
  });

  it("frees an archived Template's name for a new one", async () => {
    const template = await saved();
    await envioSending(template.id, "COMPLETED");
    await templates.deleteTemplate(template.id);

    const again = await templates.createTemplate(draft({ name: template.name }));

    expect(again.ok).toBe(true);
  });

  it("says when there is no such Template", async () => {
    expect(await templates.deleteTemplate(randomUUID())).toEqual({ ok: false, reason: "not_found" });
  });

  it("says so for a Template already archived", async () => {
    const template = await saved();
    await envioSending(template.id, "COMPLETED");
    await templates.deleteTemplate(template.id);

    expect(await templates.deleteTemplate(template.id)).toEqual({ ok: false, reason: "not_found" });
  });
});

describe("seedDemoTemplates", () => {
  it("has demo Templates that follow the rules", () => {
    for (const demo of DEMO_TEMPLATES) {
      expect(validateTemplateDraft(demo)).toEqual([]);
    }
  });

  it("upserts approved, simulated Templates and is idempotent", async () => {
    // The shared test DB may already hold the seed; leave existing rows alone.
    const existing = await prisma.template.findMany({
      where: { name: { in: DEMO_TEMPLATES.map((t) => t.name) } },
      select: { name: true },
    });
    const preexisting = new Set(existing.map((row) => row.name));

    try {
      await seedDemoTemplates(prisma);
      await seedDemoTemplates(prisma);

      const rows = await prisma.template.findMany({
        where: { name: { in: DEMO_TEMPLATES.map((t) => t.name) } },
      });
      expect(rows).toHaveLength(DEMO_TEMPLATES.length);
      for (const row of rows) {
        expect(row).toMatchObject({
          category: "UTILITY",
          approvalStatus: "APPROVED",
          approvalSimulated: true,
        });
      }
    } finally {
      await prisma.template.deleteMany({
        where: {
          name: { in: DEMO_TEMPLATES.map((t) => t.name).filter((n) => !preexisting.has(n)) },
        },
      });
    }
  });
});
