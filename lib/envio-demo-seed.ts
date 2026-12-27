/**
 * Dev-only demo data: one Envio in every state of the state machine, so the Envios list and the
 * Envio screen can be reviewed with every state on screen. Run by `pnpm run db:seed`, which skips
 * it in production.
 *
 * Safe by construction: phones are fake (5511 9000 0xxxx), and no Envio gets a `runId`, so the
 * worker's recovery job (RUNNING + runId) never picks them up and nothing is ever sent.
 * Idempotent: re-running replaces the Envios named "Demo · ..." and leaves everything else alone.
 */
import { MessageStatus, PrismaClient } from "@prisma/client";

import { DEMO_ENVIOS, DEMO_NAMES, FIRST_DEMO_PHONE, type DemoEnvioPlan } from "./demo-envios";
import { seedDemoTemplates } from "./template-seed";

const PREFIX = "Demo · ";

function minutesAgo(minutes: number): Date {
  return new Date(Date.now() - minutes * 60_000);
}

function buildMessages(campaignId: string, envio: DemoEnvioPlan, phoneBase: number) {
  const created = minutesAgo(envio.createdAgo);
  const started = envio.ranFor !== undefined ? minutesAgo(envio.createdAgo - 1) : null;
  const rows: Array<Record<string, unknown>> = [];
  let index = 0;
  let unreachableLeft = envio.unreachable ?? 0;

  for (const [status, count] of Object.entries(envio.plan) as Array<[MessageStatus, number]>) {
    for (let n = 0; n < count; n++, index++) {
      const sentAt = started ? new Date(started.getTime() + index * 20_000) : null;
      const row: Record<string, unknown> = {
        campaignId,
        phone: String(phoneBase + index),
        name: `${DEMO_NAMES[index % DEMO_NAMES.length]} ${index + 1}`,
        status,
        createdAt: created,
      };
      if (status === "SENT" || status === "DELIVERED" || status === "READ") {
        row.messageId = `demo-${campaignId.slice(0, 8)}-${index}`;
        row.sentAt = sentAt;
      }
      if (status === "DELIVERED" || status === "READ") row.deliveredAt = sentAt && new Date(sentAt.getTime() + 5_000);
      if (status === "READ") row.readAt = sentAt && new Date(sentAt.getTime() + 60_000);
      if (status === "FAILED") {
        const unreachable = unreachableLeft > 0;
        if (unreachable) unreachableLeft--;
        row.errorMessage = unreachable ? "Número sem WhatsApp" : "A mensagem não pôde ser enviada. Tente novamente.";
        row.recipientUnreachable = unreachable;
        row.retryCount = unreachable ? 0 : 1;
      }
      if (status === "SKIPPED") row.skipReason = "BLOCKLISTED";
      rows.push(row);
    }
  }
  return rows;
}

export async function seedDemoEnvios(database: PrismaClient): Promise<void> {
  await seedDemoTemplates(database);
  const templates = new Map((await database.template.findMany({ select: { id: true, name: true } })).map((t) => [t.name, t.id]));

  const removed = await database.campaign.deleteMany({ where: { name: { startsWith: PREFIX } } });
  if (removed.count > 0) console.log(`Replaced ${removed.count} earlier demo Envios.`);

  let phoneBase = FIRST_DEMO_PHONE;
  for (const envio of DEMO_ENVIOS) {
    const templateId = templates.get(envio.template);
    if (!templateId) throw new Error(`Modelo ${envio.template} not found`);

    const count = (status: MessageStatus) => envio.plan[status] ?? 0;
    const total = Object.values(envio.plan).reduce((sum, n) => sum + n, 0);
    const delivered = count("DELIVERED") + count("READ");
    const ended = ["COMPLETED", "CANCELLED", "FAILED"].includes(envio.status);

    const campaign = await database.campaign.create({
      data: {
        name: PREFIX + envio.name,
        templateId,
        createdBy: "operator",
        status: envio.status,
        totalContacts: total,
        sentCount: count("SENT") + delivered,
        deliveredCount: delivered,
        readCount: count("READ"),
        failedCount: count("FAILED"),
        skippedCount: count("SKIPPED"),
        preparedByAssistant: envio.preparedByAssistant ?? false,
        createdAt: minutesAgo(envio.createdAgo),
        startedAt: envio.ranFor !== undefined ? minutesAgo(envio.createdAgo - 1) : null,
        completedAt: ended && envio.ranFor !== undefined ? minutesAgo(envio.createdAgo - 1 - envio.ranFor) : null,
      },
    });
    await database.message.createMany({ data: buildMessages(campaign.id, envio, phoneBase) as never });
    phoneBase += total;
    console.log(`${envio.status.padEnd(9)} ${PREFIX}${envio.name} (${total} Mensagens)`);
  }
}
