import { randomUUID } from "node:crypto";

import { afterAll, afterEach, describe, expect, it } from "vitest";

import { createModeloTools, type ModeloProposal } from "@/lib/assistant-modelo-tools";
import { acceptProposal, proposalStart, type ProposalState } from "@/lib/assistente-proposal";
import { handoffStart } from "@/lib/envio-handoff";
import { createTemplates } from "@/lib/templates";
import { createTestPrismaClient } from "@/lib/test-support/test-prisma";

// A Modelo the Assistente proposed, from the tool's checked proposal,
// through the card's edits, to a Template saved by the Modelos screen's own
// path on a real Postgres, and on to Novo envio.
const prisma = createTestPrismaClient("assistente-proposal");
const names: string[] = [];

function uniqueName(prefix = "reuniao_de_pais"): string {
  const name = `${prefix}_${randomUUID().replace(/-/g, "").slice(0, 8)}`;
  names.push(name);
  return name;
}

async function proposed(): Promise<ModeloProposal> {
  const result = await createModeloTools({ database: prisma }).proposeTemplate({
    nome: uniqueName(),
    assunto: "EVENTOS",
    texto: "Olá, {{nome}}! A reunião de pais é em {{data}} às {{horario}}.",
    campos: [
      { campo: "nome", exemplo: "Maria" },
      { campo: "data", exemplo: "15/12", valor: "15/11" },
      { campo: "horario", exemplo: "19h", valor: "19h" },
    ],
  });
  if (!result.ok) throw new Error(result.problema);
  return result.proposta;
}

/** What the card's accept does: save through createTemplates, as POST /api/templates does. */
function saveWith(approvalMode: "simulated" | "external") {
  const templates = createTemplates({ database: prisma, approvalMode });
  return { templates, save: templates.createTemplate };
}

afterEach(async () => {
  await prisma.template.deleteMany({ where: { name: { in: names.splice(0) } } });
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe("accepting a proposed Modelo", () => {
  it("saves the Modelo as the Operator edited it, approved at once on Evolution, and opens Novo envio with it", async () => {
    const { templates, save } = saveWith("simulated");
    const start = proposalStart(await proposed());
    const edited: ProposalState = {
      ...start,
      nome: uniqueName("reuniao_pais_turma"),
      texto: "Olá, {{nome}}! A reunião de pais é em {{data}} às {{horario}}, no {{local}}.",
      exemplos: { ...start.exemplos, local: "Auditório" },
      valores: { ...start.valores, local: "Sala 3" },
    };

    const outcome = await acceptProposal(edited, save);

    expect(outcome.kind).toBe("ready");
    if (outcome.kind !== "ready") return;
    expect(outcome.template).toMatchObject({
      name: edited.nome,
      body: edited.texto,
      topic: "EVENTOS",
      variables: [
        { name: "nome", example: "Maria" },
        { name: "data", example: "15/12" },
        { name: "horario", example: "19h" },
        { name: "local", example: "Auditório" },
      ],
      approvalStatus: "APPROVED",
      approvalSimulated: true,
    });
    const listed = await templates.listTemplates();
    expect(listed.map((t) => t.id)).toContain(outcome.template.id);

    expect(outcome.handoff).toEqual({
      templateId: outcome.template.id,
      sharedValues: { data: "15/11", horario: "19h", local: "Sala 3" },
    });
    expect(handoffStart(outcome.handoff, listed)).toMatchObject({
      step: 2,
      templateId: outcome.template.id,
      sharedValues: { data: "15/11", horario: "19h", local: "Sala 3" },
      notice: null,
    });
  });

  it("on Meta, saves the Modelo as Em análise and does not open Novo envio", async () => {
    const outcome = await acceptProposal(proposalStart(await proposed()), saveWith("external").save);

    expect(outcome.kind).toBe("pending");
    if (outcome.kind !== "pending") return;
    expect(outcome.template).toMatchObject({ approvalStatus: "PENDING", approvalSimulated: false });
  });

  it("reports a name another active Modelo took meanwhile on the name, saving nothing", async () => {
    const { save } = saveWith("simulated");
    const start = proposalStart(await proposed());
    await save({ name: start.nome, body: "Olá, {{nome}}! Até logo.", variables: [{ name: "nome", example: "Ana" }] });

    const outcome = await acceptProposal({ ...start, texto: "Olá, {{nome}}! Outra reunião em {{data}} às {{horario}}." }, save);

    expect(outcome).toEqual({
      kind: "refused",
      violations: [
        { field: "name", code: "name_taken", message: "Já existe um modelo com esse nome. Escolha outro nome." },
      ],
    });
    expect(await prisma.template.count({ where: { name: start.nome } })).toBe(1);
  });

  it("does not save an edit that breaks the Template rules", async () => {
    const start = proposalStart(await proposed());

    const outcome = await acceptProposal({ ...start, texto: "Olá, {{Nome Completo}}! Reunião em {{data}} às {{horario}}." }, saveWith("simulated").save);

    expect(outcome.kind).toBe("refused");
    expect(await prisma.template.count({ where: { name: start.nome } })).toBe(0);
  });
});
