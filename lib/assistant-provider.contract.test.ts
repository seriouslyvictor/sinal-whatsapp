import { randomUUID } from "node:crypto";

import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@prisma/client";
import { generateText, type ModelMessage } from "ai";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { createModeloTools } from "@/lib/assistant-modelo-tools";
import { GEMINI_MODEL_ID, resolveAssistantModel } from "@/lib/assistant-provider";
import { runAssistantTurn, type AssistantLogger } from "@/lib/assistant-turn";
import type { ColadaForModel } from "@/lib/assistente-colada";
import type { PlanilhaForModel } from "@/lib/assistente-planilha";
import {
  readGeminiFixtures,
  recordingFetch,
  stepUsage,
  writeGeminiFixtures,
  type GeminiExchange,
  type GeminiStep,
} from "@/lib/test-support/gemini-recording";

// The Assistente's provider contract: real, billed calls to Gemini
// through the real seam, tool loop and route, on a real Postgres. It checks
// that Gemini accepts what the app sends and answers in the shape the app
// reads, not how well it answers (that is the evals). Opt-in:
// `pnpm run test:assistant:contract`, with the test key in .env.live.
// `pnpm run test:assistant:contract:record` also rewrites the recorded
// responses the faked-model tests replay.
const apiKey = process.env.GOOGLE_GENERATIVE_AI_API_KEY?.trim() ?? "";
const recording = process.env.RECORD_ASSISTANT_FIXTURES === "1";

if (!apiKey) {
  console.warn(
    "[assistant contract] GOOGLE_GENERATIVE_AI_API_KEY is not set: skipping the provider contract suite. " +
      "Put the test key in .env.live.",
  );
}

// A made-up Modelo and request: no Recipient data from real people.
const BODY = "Olá, {{nome}}! A reunião de pais será em {{data}} às {{horario}}, no {{local}}.";
const REQUEST = "Preciso avisar a turma que a reunião de pais é dia 15 às 19h, no auditório.";
const NOW = new Date("2026-11-14T15:00:00Z");

describe.runIf(apiKey)("the Assistente's provider contract (real Gemini)", () => {
  const databaseUrl = process.env.DATABASE_URL ?? "";
  const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: databaseUrl }) });
  const templateIds: string[] = [];
  const recorded: Record<string, GeminiStep[]> = {};
  let modelo: { id: string; name: string };

  beforeAll(async () => {
    const databaseName = databaseUrl ? new URL(databaseUrl).pathname.slice(1) : "";
    if (!/test/i.test(databaseName)) {
      throw new Error(`the contract suite needs DATABASE_URL pointing at a test database (got "${databaseName}")`);
    }
    const name = `reuniao_de_pais_${randomUUID().replace(/-/g, "").slice(0, 8)}`;
    modelo = await prisma.template.create({
      data: {
        name,
        activeName: name,
        body: BODY,
        variables: [
          { name: "nome", example: "Maria" },
          { name: "data", example: "15/12" },
          { name: "horario", example: "19h" },
          { name: "local", example: "Auditório" },
        ],
        topic: "EVENTOS",
        approvalStatus: "APPROVED",
      },
      select: { id: true, name: true },
    });
    templateIds.push(modelo.id);
  });

  afterAll(async () => {
    await prisma.template.deleteMany({ where: { id: { in: templateIds } } });
    await prisma.$disconnect();
    if (recording && Object.keys(recorded).length > 0) {
      const previous = readGeminiFixtures();
      writeGeminiFixtures({
        model: GEMINI_MODEL_ID,
        recordedAt: new Date().toISOString(),
        turns: { ...previous.turns, ...recorded },
      });
    }
  });

  function capturingLogger() {
    const lines: Record<string, unknown>[] = [];
    const logger: AssistantLogger = { info: (line) => void lines.push(line), error: (line) => void lines.push(line) };
    return { logger, lines };
  }

  /** One real turn through the seam and tool loop, with every exchange recorded. */
  async function realTurn(request: string, planilha?: PlanilhaForModel, colada?: ColadaForModel) {
    const recorder = recordingFetch();
    const model = resolveAssistantModel({ GOOGLE_GENERATIVE_AI_API_KEY: apiKey }, { fetch: recorder.fetch });
    if (!model) throw new Error("the seam resolved no model with the key set");
    const { logger, lines } = capturingLogger();
    const messages: ModelMessage[] = [{ role: "user", content: request }];
    const result = await runAssistantTurn({
      model,
      messages,
      modelos: createModeloTools({ database: prisma }),
      planilha,
      colada,
      logger,
      now: NOW,
    });
    const errors: unknown[] = [];
    await result.consumeStream({ onError: (error) => void errors.push(error) });
    const exchanges = await recorder.settled();
    return { steps: await result.steps, exchanges, lines, errors };
  }

  function expectAccepted(exchanges: GeminiExchange[]) {
    expect(exchanges.length).toBeGreaterThan(0);
    for (const exchange of exchanges) {
      // A rejected tool set is a 400 INVALID_ARGUMENT; a retired model id a 404.
      expect({ status: exchange.status, body: exchange.status === 200 ? null : exchange.chunks }).toEqual({ status: 200, body: null });
    }
  }

  function keep(turn: string, exchanges: GeminiExchange[]) {
    recorded[turn] = exchanges.map((exchange) => exchange.chunks);
  }

  it("still answers on the pinned model id", async () => {
    const recorder = recordingFetch();
    const model = resolveAssistantModel({ GOOGLE_GENERATIVE_AI_API_KEY: apiKey }, { fetch: recorder.fetch });
    if (!model) throw new Error("the seam resolved no model with the key set");

    const result = await generateText({ model, prompt: "Responda apenas: ok" });
    const [exchange] = await recorder.settled();

    expect(exchange.url).toContain(`models/${GEMINI_MODEL_ID}:generateContent`);
    expectAccepted([exchange]);
    expect(result.text.trim().length).toBeGreaterThan(0);
    console.log(`[assistant contract] ${GEMINI_MODEL_ID} answered as modelVersion ${String(exchange.chunks[0].modelVersion)}`);
  });

  it("accepts the full tool set and ends a matching request in a tool call the loop reads", async () => {
    const { steps, exchanges, errors } = await realTurn(REQUEST);

    expectAccepted(exchanges);
    expect(errors).toEqual([]);
    // Every tool the app declares without a Planilha reached the provider in the request.
    const declared = (exchanges[0].request.tools as { functionDeclarations: { name: string }[] }[]).flatMap((tool) =>
      tool.functionDeclarations.map((declaration) => declaration.name),
    );
    expect(declared.sort()).toEqual(["get_template", "offer_template", "propose_template"]);
    // Shape, not judgement: the turn ends in one of the app's answer tools with a result the loop produced.
    const results = steps.flatMap((step) => step.toolResults);
    expect(results.length).toBeGreaterThan(0);
    expect(["offer_template", "propose_template"]).toContain(results.at(-1)?.toolName);
    expect(results.at(-1)?.output).toEqual(expect.objectContaining({ ok: expect.any(Boolean) }));
    keep("offer", exchanges);
  });

  it("accepts the full tool set with set_column_matching, and ends a Planilha turn in a matching the loop reads", async () => {
    // A made-up Planilha, as the chat sends it: headers and masked sample rows, beside the messages.
    const planilha: PlanilhaForModel = {
      templateId: modelo.id,
      headers: ["Aluno(a) - nome completo", "WhatsApp do resp.", "Série/Turma"],
      sampleRows: [
        ["Pedro Alves", "(11) 9XXXX-XXXX", "3º A"],
        ["Lia Costa", "21 9XXXX-XXXX", "3º B"],
      ],
      phoneColumn: "WhatsApp do resp.",
      columnMapping: {},
      missing: ["nome"],
    };
    const { steps, exchanges, errors } = await realTurn("Anexei a Planilha turma.xlsx (2 Destinatários).", planilha);

    expectAccepted(exchanges);
    expect(errors).toEqual([]);
    const declared = (exchanges[0].request.tools as { functionDeclarations: { name: string }[] }[]).flatMap((tool) =>
      tool.functionDeclarations.map((declaration) => declaration.name),
    );
    expect(declared.sort()).toEqual(["get_template", "offer_template", "propose_template", "set_column_matching"]);
    const results = steps.flatMap((step) => step.toolResults);
    expect(results.at(-1)?.toolName).toBe("set_column_matching");
    expect(results.at(-1)?.output).toEqual(expect.objectContaining({ ok: expect.any(Boolean) }));
    keep("planilha", exchanges);
  });

  it("accepts the full tool set with read_recipients, and ends a pasted-list turn in a reading the loop reads", async () => {
    // Made-up lines, as the chat sends them: only those the existing parser could not read.
    const colada: ColadaForModel = {
      templateId: modelo.id,
      campos: [],
      linhas: [
        "Pedro Alves 11 98765-4321, Lia Costa (mãe do Davi) 21 99876-5432",
        "Rui Prado",
        "11 97654-3210",
        "ligar só depois das 18h",
      ],
      turno: "attach",
    };
    const { steps, exchanges, errors } = await realTurn("Colei uma lista de Destinatários.", undefined, colada);

    expectAccepted(exchanges);
    expect(errors).toEqual([]);
    const declared = (exchanges[0].request.tools as { functionDeclarations: { name: string }[] }[]).flatMap((tool) =>
      tool.functionDeclarations.map((declaration) => declaration.name),
    );
    expect(declared.sort()).toEqual(["get_template", "offer_template", "propose_template", "read_recipients"]);
    const results = steps.flatMap((step) => step.toolResults);
    expect(results.at(-1)?.toolName).toBe("read_recipients");
    expect(results.at(-1)?.output).toEqual(expect.objectContaining({ ok: expect.any(Boolean) }));
    console.log(`[assistant contract] reading: ${JSON.stringify(results.at(-1)?.output)}`);
    keep("colada", exchanges);
  });

  it("completes a two-step turn, get_template then offer_template, sending the thought signature back", async () => {
    const { steps, exchanges, errors } = await realTurn(
      `${REQUEST} Antes de oferecer, leia o texto do Modelo ${modelo.name} com get_template para conferir.`,
    );

    expectAccepted(exchanges);
    expect(errors).toEqual([]);
    const calls = steps.flatMap((step) => step.toolCalls.map((call) => call.toolName));
    expect(calls[0]).toBe("get_template");
    expect(calls.slice(1)).toContain("offer_template");
    expect(steps[0].toolResults[0]?.output).toEqual(expect.objectContaining({ ok: true }));

    // Gemini signs its function calls; the next request must carry the signature back unchanged.
    const firstParts = exchanges[0].chunks.flatMap(
      (chunk) => (chunk.candidates as { content?: { parts?: { thoughtSignature?: string }[] } }[] | undefined)?.[0]?.content?.parts ?? [],
    );
    const signature = firstParts.find((part) => part.thoughtSignature)?.thoughtSignature;
    expect(signature, "the provider sent no thought signature on its function call").toBeTruthy();
    expect(JSON.stringify(exchanges[1].request.contents)).toContain(signature);
    keep("getThenOffer", exchanges);
  });

  it("reports input, output and cached token counts where the usage log reads them", async () => {
    const { exchanges, lines } = await realTurn(REQUEST);

    expectAccepted(exchanges);
    const stepLines = lines.filter((line) => line.event === "assistant.step");
    expect(stepLines).toHaveLength(exchanges.length);
    stepLines.forEach((line, index) => {
      const usage = stepUsage(exchanges[index].chunks);
      expect(usage.promptTokenCount, "usageMetadata.promptTokenCount").toBeGreaterThan(0);
      expect(usage.candidatesTokenCount, "usageMetadata.candidatesTokenCount").toBeGreaterThan(0);
      expect(line.inputTokens).toBe(usage.promptTokenCount);
      expect(line.outputTokens).toBe(usage.candidatesTokenCount + (usage.thoughtsTokenCount ?? 0));
      // Gemini leaves cachedContentTokenCount out when nothing came from its cache.
      expect(line.cachedTokens).toBe(usage.cachedContentTokenCount ?? 0);
    });
    console.log(`[assistant contract] usage per step: ${JSON.stringify(stepLines)}`);
  });

  it("reports the tokens Gemini served from its cache, once the prompt is long enough to be cached", async () => {
    // Implicit caching needs a prompt of a few thousand tokens; a long Modelo index gives one.
    const names = Array.from({ length: 300 }, (_, i) => `aviso_contrato_${String(i).padStart(3, "0")}_${randomUUID().slice(0, 4)}`);
    await prisma.template.createMany({
      data: names.map((name) => ({
        name,
        activeName: name,
        body: "Olá, {{nome}}! Aviso da secretaria sobre {{assunto}} em {{data}}.",
        variables: [
          { name: "nome", example: "Maria" },
          { name: "assunto", example: "matrícula" },
          { name: "data", example: "15/12" },
        ],
        topic: "AVISOS_GERAIS",
        approvalStatus: "APPROVED" as const,
      })),
    });
    try {
      await realTurn(REQUEST); // fills the cache
      const { exchanges, lines } = await realTurn(REQUEST);

      expectAccepted(exchanges);
      const first = lines.find((line) => line.event === "assistant.step");
      const usage = stepUsage(exchanges[0].chunks);
      expect(usage.cachedContentTokenCount, "usageMetadata.cachedContentTokenCount").toBeGreaterThan(0);
      expect(first?.cachedTokens).toBe(usage.cachedContentTokenCount);
      console.log(`[assistant contract] cached step: ${JSON.stringify(first)}`);
      keep("cachedOffer", exchanges);
    } finally {
      await prisma.template.deleteMany({ where: { name: { in: names } } });
    }
  });

  it("streams a turn end to end through the real /api/assistant route, behind the login", async () => {
    // The route reads the key and Postgres from the environment, like production.
    process.env.AUTH_SECRET ||= "assistant-contract-suite-secret";
    process.env.AUTH_TRUST_HOST = "true";
    const [{ default: proxy }, { POST }, { encode }, { NextRequest }] = await Promise.all([
      import("@/proxy"),
      import("@/app/api/assistant/route"),
      import("next-auth/jwt"),
      import("next/server"),
    ]);
    const body = JSON.stringify({ messages: [{ id: "u1", role: "user", parts: [{ type: "text", text: REQUEST }] }] });
    const assistantRequest = (cookie?: string) =>
      new NextRequest("http://localhost:3000/api/assistant", {
        method: "POST",
        // A browser on the local app sends these; Auth.js derives the session cookie's name from them.
        headers: {
          host: "localhost:3000",
          "x-forwarded-proto": "http",
          "content-type": "application/json",
          ...(cookie ? { cookie } : {}),
        },
        body,
      });
    const gate = (request: InstanceType<typeof NextRequest>) =>
      (proxy as unknown as (request: InstanceType<typeof NextRequest>, event: unknown) => Promise<Response>)(request, {});

    // Without a login the gate refuses before anything reaches the model.
    expect((await gate(assistantRequest())).status).toBe(401);

    const salt = "authjs.session-token";
    const token = await encode({ token: { sub: "operator", name: "Operator" }, secret: process.env.AUTH_SECRET, salt });
    const loggedIn = assistantRequest(`${salt}=${token}`);
    const passed = await gate(loggedIn);
    // With the session cookie the gate lets the request through to the route.
    expect(passed.headers.get("x-middleware-next")).toBe("1");

    const response = await POST(assistantRequest(`${salt}=${token}`));
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("text/event-stream");
    const events = (await response.text())
      .split(/\n\n/)
      .map((frame) => frame.replace(/^data: /, "").trim())
      .filter((data) => data && data !== "[DONE]")
      .map((data) => JSON.parse(data) as { type: string; toolName?: string });
    const types = events.map((event) => event.type);

    expect(types[0]).toBe("start");
    expect(types.at(-1)).toBe("finish");
    expect(types).not.toContain("error");
    // The chat reads the answer from the tool parts the stream carries.
    expect(types).toContain("tool-output-available");
    console.log(`[assistant contract] route stream: ${[...new Set(types)].join(", ")}`);
  });
});
