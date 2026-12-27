import type { PrismaClient } from "@prisma/client";
import { EvolutionAPI } from "@/lib/evolution-api";
import { createEvolutionConnectionAdapter } from "@/lib/evolution-connection-adapter";
import { createSenderNumbers, INSTITUTION_SENDER_ID } from "@/lib/sender-numbers";

export const FIXTURE_TEMPLATE_NAME = "fixture_campaign_template";

/**
 * The Template every test Campaign points at (a Campaign requires one).
 * Shared and idempotent, so test files running in parallel can all call it.
 */
export async function ensureFixtureTemplateId(
  database: Pick<PrismaClient, "template">,
): Promise<string> {
  const template = await database.template.upsert({
    where: { activeName: FIXTURE_TEMPLATE_NAME },
    create: {
      name: FIXTURE_TEMPLATE_NAME,
      activeName: FIXTURE_TEMPLATE_NAME,
      body: "Olá {{nome}}, tudo bem?",
      variables: [{ name: "nome", example: "Maria" }],
      approvalStatus: "APPROVED",
      approvalSimulated: true,
    },
    update: {},
  });
  return template.id;
}

export const FIXTURE_CREATED_BY = "conta-compartilhada";

// Paired without Warm-up, so the day's limit is the provider's maximum unless a test sets one up.
export async function ensureFixtureSenderNumber(database: Pick<PrismaClient, "senderNumber" | "warmUp">) {
  await database.warmUp.deleteMany({ where: { phone: "5511987654300" } });
  const number = await database.senderNumber.upsert({
    where: { id: INSTITUTION_SENDER_ID },
    create: { id: INSTITUTION_SENDER_ID, active: true, warmUpRequested: false, providerAccountId: "fixture-instance", phone: "5511987654300", credentials: { instanceName: "sinal-fixture", instanceId: "fixture-instance", instanceToken: "fixture-token" } },
    update: { warmUpRequested: false },
  });
  return number.id;
}

/** Only the paired HTTP edge is doubled, with verified Evolution Go status. */
export function fixtureSenderNumbers(database: PrismaClient, connected = true) {
  const fetch: typeof globalThis.fetch = async () => Response.json({ data: { Connected: connected, LoggedIn: connected, JID: connected ? "5511987654300@s.whatsapp.net" : "" } });
  const api = new EvolutionAPI("https://evolution.test", "fixture-admin", fetch);
  return createSenderNumbers({ database, adapter: createEvolutionConnectionAdapter(() => api, () => ({})) });
}
