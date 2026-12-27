import type { PrismaClient } from "@prisma/client";

import type { TemplateDraft } from "@/lib/template-rules";
import { DEFAULT_TEMPLATE_TOPIC } from "@/lib/template-topics";

export const DEMO_TEMPLATES: readonly TemplateDraft[] = [
  {
    name: "lembrete_horario",
    topic: "AGENDA",
    body: "Olá, {{nome}}! Lembrete: seu horário de {{servico}} é em {{data}}, às {{horario}}. Esperamos você!",
    variables: [
      { name: "nome", example: "Maria" },
      { name: "servico", example: "Fotografia" },
      { name: "data", example: "12/10" },
      { name: "horario", example: "19h" },
    ],
  },
  {
    name: "mudanca_horario",
    topic: "AGENDA",
    body: "Olá, {{nome}}. Seu horário de {{servico}} em {{data}} mudou e agora começa às {{novo_horario}}. Qualquer dúvida, fale com a gente.",
    variables: [
      { name: "nome", example: "João" },
      { name: "servico", example: "Cerâmica" },
      { name: "data", example: "15/10" },
      { name: "novo_horario", example: "20h30" },
    ],
  },
  {
    name: "atualizacao_cadastro",
    topic: "CADASTRO",
    body: "Olá, {{nome}}! Seu cadastro para {{servico}} foi atualizado. Confira os dados até {{prazo}}. Obrigado!",
    variables: [
      { name: "nome", example: "Ana" },
      { name: "servico", example: "Aquarela" },
      { name: "prazo", example: "30/10" },
    ],
  },
];

/** Idempotent: upserts the demo Modelos by name as approved (simulated). */
export async function seedDemoTemplates(database: PrismaClient): Promise<void> {
  for (const draft of DEMO_TEMPLATES) {
    const data = {
      body: draft.body,
      variables: draft.variables.map(({ name, example }) => ({ name, example })),
      category: "UTILITY" as const,
      topic: draft.topic ?? DEFAULT_TEMPLATE_TOPIC,
      approvalStatus: "APPROVED" as const,
      approvalSimulated: true,
    };
    await database.template.upsert({
      where: { activeName: draft.name },
      create: { name: draft.name, activeName: draft.name, ...data },
      update: data,
    });
  }
}
