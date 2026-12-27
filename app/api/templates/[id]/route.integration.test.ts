import { randomUUID } from "node:crypto";

import { NextRequest } from "next/server";
import { afterAll, afterEach, describe, expect, it } from "vitest";

import { DELETE, PATCH } from "@/app/api/templates/[id]/route";
import { getPrisma } from "@/lib/prisma";
import { fakePng } from "@/lib/test-support/image-fixtures";

// Runs against a real, migrated Postgres, like CI.
const databaseUrl = process.env.DATABASE_URL ?? "";
const databaseName = databaseUrl ? new URL(databaseUrl).pathname.slice(1) : "";
if (!/test/i.test(databaseName)) {
  throw new Error(`template route integration tests need DATABASE_URL pointing at a test database (got "${databaseName}")`);
}

const prisma = getPrisma();
const templateIds: string[] = [];

function uniqueName(): string {
  return `r_${randomUUID().replace(/-/g, "").slice(0, 12)}`;
}

async function savedTemplate(overrides: { imageData?: Uint8Array<ArrayBuffer>; imageType?: string } = {}) {
  const name = uniqueName();
  const template = await prisma.template.create({
    data: {
      ...overrides,
      name,
      activeName: name,
      body: "Olá, {{nome}}!",
      variables: [{ name: "nome", example: "Maria" }],
      approvalStatus: "APPROVED",
      approvalSimulated: true,
    },
  });
  templateIds.push(template.id);
  return template;
}

function call(id: string) {
  return { params: Promise.resolve({ id }) };
}

function deleteRequest(id: string) {
  return new NextRequest(`http://localhost/api/templates/${id}`, { method: "DELETE" });
}

function patchJson(id: string, body: unknown) {
  return new NextRequest(`http://localhost/api/templates/${id}`, {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

function patchForm(id: string, fields: ReturnType<typeof edit>, extra: Record<string, string | File>) {
  const form = new FormData();
  form.set("name", fields.name);
  form.set("body", fields.body);
  form.set("variables", JSON.stringify(fields.variables));
  for (const [key, value] of Object.entries(extra)) form.set(key, value);
  return new NextRequest(`http://localhost/api/templates/${id}`, { method: "PATCH", body: form });
}

function edit(name: string, overrides: Record<string, unknown> = {}) {
  return { name, body: "Oi, {{nome}}! Até {{data}}.", variables: [{ name: "nome", example: "Ana" }, { name: "data", example: "12/10" }], ...overrides };
}

afterEach(async () => {
  await prisma.campaign.deleteMany({ where: { templateId: { in: templateIds } } });
  await prisma.template.deleteMany({ where: { id: { in: templateIds.splice(0) } } });
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe("PATCH /api/templates/[id]", () => {
  it("saves the edit and returns the Template", async () => {
    const template = await savedTemplate();

    const response = await PATCH(patchJson(template.id, edit(template.name, { topic: "EVENTOS" })), call(template.id));

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      template: { id: template.id, name: template.name, body: "Oi, {{nome}}! Até {{data}}.", topic: "EVENTOS" },
    });
  });

  it("answers 422 with the violations for an edit that breaks the rules", async () => {
    const template = await savedTemplate();
    const other = await savedTemplate();

    const response = await PATCH(patchJson(template.id, edit(other.name)), call(template.id));

    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({ violations: [{ field: "name", code: "name_taken" }] });
  });

  it("answers 409 while an Envio using it is still sending", async () => {
    const template = await savedTemplate();
    await prisma.campaign.create({ data: { name: "Envio", templateId: template.id, createdBy: "test", status: "RUNNING" } });

    const response = await PATCH(patchJson(template.id, edit(template.name)), call(template.id));

    expect(response.status).toBe(409);
    expect(await response.json()).toHaveProperty("error");
  });

  it("answers 404 for an unknown Template", async () => {
    const id = randomUUID();

    const response = await PATCH(patchJson(id, edit(uniqueName())), call(id));

    expect(response.status).toBe(404);
  });

  it("replaces the image from a multipart edit", async () => {
    const template = await savedTemplate();
    const image = fakePng(2048);

    const response = await PATCH(patchForm(template.id, edit(template.name), { image: new File([image.bytes as BlobPart], "aviso.png", { type: "image/png" }) }), call(template.id));

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ template: { hasImage: true } });
  });

  it("takes the image off when the multipart edit asks to", async () => {
    const image = fakePng(2048);
    const template = await savedTemplate({ imageData: Buffer.from(image.bytes), imageType: image.contentType });

    const response = await PATCH(patchForm(template.id, edit(template.name), { removeImage: "true" }), call(template.id));

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ template: { hasImage: false } });
  });

  it("answers 400 for a malformed body", async () => {
    const template = await savedTemplate();

    const response = await PATCH(patchJson(template.id, { name: template.name }), call(template.id));

    expect(response.status).toBe(400);
  });
});

describe("DELETE /api/templates/[id]", () => {
  it("deletes an unused Template and says so", async () => {
    const template = await savedTemplate();

    const response = await DELETE(deleteRequest(template.id), call(template.id));

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ outcome: "deleted" });
  });

  it("answers 404 for an unknown Template", async () => {
    const id = randomUUID();

    const response = await DELETE(deleteRequest(id), call(id));

    expect(response.status).toBe(404);
    expect(await response.json()).toHaveProperty("error");
  });
});
