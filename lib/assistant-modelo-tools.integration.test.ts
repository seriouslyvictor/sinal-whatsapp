import { randomUUID } from "node:crypto";

import type { TemplateApprovalStatus } from "@prisma/client";
import { afterAll, afterEach, describe, expect, it } from "vitest";

import { createModeloTools, type ProposeTemplateInput } from "@/lib/assistant-modelo-tools";
import { createTestPrismaClient } from "@/lib/test-support/test-prisma";

// The Assistente's Modelo tools on a real Postgres. No model here: the
// handlers are plain functions the tool loop calls.
const prisma = createTestPrismaClient("assistant-modelo-tools");
const templateIds: string[] = [];

async function createModelo(
  overrides: { approvalStatus?: TemplateApprovalStatus; archived?: boolean; prefix?: string } = {},
) {
  const name = `${overrides.prefix ?? "reuniao_de_pais"}_${randomUUID().replace(/-/g, "").slice(0, 8)}`;
  const template = await prisma.template.create({
    data: {
      name,
      activeName: overrides.archived ? null : name,
      archivedAt: overrides.archived ? new Date() : null,
      body: "Olá, {{nome}}! Reunião de pais em {{data}} às {{horario}}.",
      variables: [
        { name: "nome", example: "Maria" },
        { name: "data", example: "15/12" },
        { name: "horario", example: "19h" },
      ],
      topic: "EVENTOS",
      approvalStatus: overrides.approvalStatus ?? "APPROVED",
    },
  });
  templateIds.push(template.id);
  return template;
}

afterEach(async () => {
  await prisma.template.deleteMany({ where: { id: { in: templateIds.splice(0) } } });
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe("the Modelo index", () => {
  it("lists active, approved Modelos by id, name, Assunto and Campo names, without bodies", async () => {
    const approved = await createModelo();
    const pending = await createModelo({ approvalStatus: "PENDING" });
    const archived = await createModelo({ archived: true });

    const index = await createModeloTools({ database: prisma }).index();

    expect(index).toContainEqual({
      id: approved.id,
      nome: approved.name,
      assunto: "Eventos",
      campos: ["nome", "data", "horario"],
    });
    const ids = index.map((entry) => entry.id);
    expect(ids).not.toContain(pending.id);
    expect(ids).not.toContain(archived.id);
    expect(JSON.stringify(index)).not.toContain("Reunião de pais em");
  });
});

describe("get_template", () => {
  it("returns one Modelo's body and Campo examples", async () => {
    const modelo = await createModelo();
    expect(await createModeloTools({ database: prisma }).getTemplate(modelo.id)).toEqual({
      ok: true,
      modelo: {
        id: modelo.id,
        nome: modelo.name,
        texto: "Olá, {{nome}}! Reunião de pais em {{data}} às {{horario}}.",
        campos: [
          { nome: "nome", exemplo: "Maria" },
          { nome: "data", exemplo: "15/12" },
          { nome: "horario", exemplo: "19h" },
        ],
      },
    });
  });

  it("refuses an archived, unapproved or unknown Modelo, so the model picks from the index", async () => {
    const tools = createModeloTools({ database: prisma });
    const refusal = { ok: false, problema: "Esse Modelo não está na lista de Modelos disponíveis. Use um id da lista." };
    expect(await tools.getTemplate((await createModelo({ archived: true })).id)).toEqual(refusal);
    expect(await tools.getTemplate((await createModelo({ approvalStatus: "REJECTED" })).id)).toEqual(refusal);
    expect(await tools.getTemplate(randomUUID())).toEqual(refusal);
    expect(await tools.getTemplate("não-é-um-uuid")).toEqual(refusal);
  });
});

describe("propose_template", () => {
  const proposal = (overrides: Partial<ProposeTemplateInput> = {}): ProposeTemplateInput => ({
    nome: `reuniao_de_pais_${randomUUID().replace(/-/g, "").slice(0, 8)}`,
    assunto: "EVENTOS",
    texto: "Olá, {{nome}}! A reunião de pais é em {{data}} às {{horario}}, no {{local}}.",
    campos: [
      { campo: "horario", exemplo: "19h", valor: "19h" },
      { campo: "nome", exemplo: "Maria" },
      { campo: "data", exemplo: "15/12", valor: "15/11" },
      { campo: "local", exemplo: "Auditório", valor: "" },
    ],
    ...overrides,
  });

  it("returns the proposal with its Campos in body order and the stated values as Shared Values, saving nothing", async () => {
    const input = proposal();
    const before = await prisma.template.count();

    const result = await createModeloTools({ database: prisma }).proposeTemplate(input);

    expect(result).toEqual({
      ok: true,
      proposta: {
        nome: input.nome,
        assunto: "EVENTOS",
        texto: "Olá, {{nome}}! A reunião de pais é em {{data}} às {{horario}}, no {{local}}.",
        campos: [
          { nome: "nome", exemplo: "Maria" },
          { nome: "data", exemplo: "15/12" },
          { nome: "horario", exemplo: "19h" },
          { nome: "local", exemplo: "Auditório" },
        ],
        sharedValues: { data: "15/11", horario: "19h" },
      },
    });
    expect(await prisma.template.count()).toBe(before);
  });

  it("returns every Template rule the proposal breaks, for the model to correct", async () => {
    const result = await createModeloTools({ database: prisma }).proposeTemplate(
      proposal({
        nome: "Reunião de pais",
        texto: "{{nome}}, a reunião é em {{Data-Aula}}.",
        campos: [
          { campo: "nome", exemplo: "Maria" },
          { campo: "Data-Aula", exemplo: "15/12", valor: "15/11" },
        ],
      }),
    );

    expect(result).toEqual({
      ok: false,
      problema: [
        'O nome do modelo só pode ter letras minúsculas, números e sublinhado (_), sem espaços nem acentos. Que tal "reuniao_de_pais"?',
        'O Campo "Data-Aula" não é válido: use só letras minúsculas, números e sublinhado (_), sem espaços, hífen nem acentos. Tente {{data_aula}}.',
        'O texto não pode começar com um Campo. Comece com uma palavra, por exemplo: "Olá, {{nome}}".',
      ].join("\n"),
    });
  });

  it("refuses a Campo listed but missing from the text, and one in the text with no example", async () => {
    const result = await createModeloTools({ database: prisma }).proposeTemplate(
      proposal({
        texto: "Olá, {{nome}}! A reunião é em {{data}}.",
        campos: [
          { campo: "nome", exemplo: "Maria" },
          { campo: "sala", exemplo: "Auditório", valor: "Auditório" },
        ],
      }),
    );

    expect(result).toEqual({
      ok: false,
      problema: [
        'Falta um exemplo para o Campo "data".',
        'O Campo "sala" tem um exemplo, mas não aparece no texto. Use {{sala}} no texto ou remova o exemplo.',
      ].join("\n"),
    });
  });

  it("refuses the name of an active Modelo, but not of an archived one", async () => {
    const tools = createModeloTools({ database: prisma });
    const active = await createModelo({ approvalStatus: "PENDING" });
    const archived = await createModelo({ archived: true });

    expect(await tools.proposeTemplate(proposal({ nome: active.name }))).toEqual({
      ok: false,
      problema: `Já existe um Modelo chamado ${active.name}. Se ele serve, ofereça esse; senão, escolha outro nome.`,
    });
    expect(await tools.proposeTemplate(proposal({ nome: archived.name }))).toMatchObject({ ok: true });
  });

  it("refuses a Shared Value that breaks the Shared Value rules", async () => {
    const result = await createModeloTools({ database: prisma }).proposeTemplate(
      proposal({
        campos: [
          { campo: "nome", exemplo: "Maria" },
          { campo: "data", exemplo: "15/12", valor: "15/11\n16/11" },
          { campo: "horario", exemplo: "19h" },
          { campo: "local", exemplo: "Auditório" },
        ],
      }),
    );
    expect(result).toEqual({ ok: false, problema: "Campo data: Escreva em uma linha só, sem quebra de linha." });
  });

  it("refuses an Assunto that is not one of the app's", async () => {
    expect(await createModeloTools({ database: prisma }).proposeTemplate(proposal({ assunto: "REUNIOES" }))).toEqual({
      ok: false,
      problema:
        "Assunto REUNIOES não existe. Use um destes: CADASTRO, AGENDA, EVENTOS, FINANCEIRO, DOCUMENTOS, AVISOS_GERAIS.",
    });
  });
});

describe("offer_template", () => {
  it("accepts a Modelo with Shared Values for some of its Campos, leaving the rest out", async () => {
    const modelo = await createModelo();
    const before = await prisma.template.findUniqueOrThrow({ where: { id: modelo.id } });

    const result = await createModeloTools({ database: prisma }).offerTemplate({
      templateId: modelo.id,
      sharedValues: [{ campo: "data", valor: "15/11" }],
    });

    expect(result).toEqual({
      ok: true,
      oferta: { templateId: modelo.id, nome: modelo.name, sharedValues: { data: "15/11" } },
    });
    // Read-only: the offer changes nothing.
    expect(await prisma.template.findUniqueOrThrow({ where: { id: modelo.id } })).toEqual(before);
  });

  it("refuses a Modelo that is unknown, archived or not approved", async () => {
    const tools = createModeloTools({ database: prisma });
    for (const templateId of [
      randomUUID(),
      (await createModelo({ archived: true })).id,
      (await createModelo({ approvalStatus: "PENDING" })).id,
    ]) {
      expect(await tools.offerTemplate({ templateId, sharedValues: [] })).toEqual({
        ok: false,
        problema: "Esse Modelo não está na lista de Modelos disponíveis. Use um id da lista.",
      });
    }
  });

  it("refuses a Shared Value for a Campo the Modelo lacks, naming the Campos it has", async () => {
    const modelo = await createModelo();
    expect(
      await createModeloTools({ database: prisma }).offerTemplate({
        templateId: modelo.id,
        sharedValues: [{ campo: "sala", valor: "Auditório" }],
      }),
    ).toEqual({ ok: false, problema: "Esse Modelo não tem o Campo sala. Os Campos dele são: nome, data, horario." });
  });

  it("refuses a Shared Value that breaks the Shared Value rules, and a blank or repeated one", async () => {
    const modelo = await createModelo();
    const offer = (sharedValues: { campo: string; valor: string }[]) =>
      createModeloTools({ database: prisma }).offerTemplate({ templateId: modelo.id, sharedValues });

    expect(await offer([{ campo: "data", valor: "15/11\n16/11" }])).toEqual({
      ok: false,
      problema: "Campo data: Escreva em uma linha só, sem quebra de linha.",
    });
    expect(await offer([{ campo: "data", valor: "x".repeat(101) }])).toEqual({
      ok: false,
      problema: "Campo data: Use no máximo 100 caracteres.",
    });
    expect(await offer([{ campo: "data", valor: "  " }])).toEqual({
      ok: false,
      problema: "Campo data: deixe de fora um Campo que o pedido não diz, em vez de mandá-lo vazio.",
    });
    expect(
      await offer([
        { campo: "data", valor: "15/11" },
        { campo: "data", valor: "16/11" },
      ]),
    ).toEqual({ ok: false, problema: "Campo data: mande um valor só por Campo." });
  });
});
