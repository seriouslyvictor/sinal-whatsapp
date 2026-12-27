import "dotenv/config";

import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@prisma/client";

import { seedDemoEnvios } from "../lib/envio-demo-seed";
import { seedDemoTemplates } from "../lib/template-seed";

const prisma = new PrismaClient({
  adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }),
});

// Demo Modelos, then (outside production) one demo Envio in every state. The demo Envios have fake
// phones and no runId, so the worker never sends them.
async function seed(): Promise<void> {
  await seedDemoTemplates(prisma);
  console.log("Seeded demo Modelos de mensagem.");

  if (process.env.NODE_ENV === "production") {
    console.log("Skipped the demo Envios: they are for local development only.");
    return;
  }
  await seedDemoEnvios(prisma);
  console.log("Seeded one demo Envio in every state.");
}

seed()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
