import { execFileSync } from "node:child_process";
import { appendFileSync, writeFileSync } from "node:fs";

import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@prisma/client";
import type { LanguageModelUsage } from "ai";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { EVAL_CASES, EVAL_TODAY } from "@/lib/assistant-eval-cases";
import {
  EVAL_DEFAULTS,
  formatEvalReport,
  summarizeCase,
  type CaseFailure,
  type CaseSummary,
  type EvalCase,
  type EvalColada,
  type EvalPlanilha,
  type Repetition,
  type TurnAnswer,
} from "@/lib/assistant-eval";
import { createModeloTools, type ModeloProposal, type ModeloTools } from "@/lib/assistant-modelo-tools";
import type { ColadaReading } from "@/lib/assistant-colada-tools";
import type { ColumnMatching } from "@/lib/assistant-planilha-tools";
import {
  coladaAsTable,
  coladaForTurn,
  NAME_HEADER,
  NO_COLADA_CORRECTIONS,
  PHONE_HEADER,
  readPastedText,
  type ColadaForModel,
  type ColadaRead,
} from "@/lib/assistente-colada";
import { planilhaForTurn, readPlanilha, type PlanilhaForModel } from "@/lib/assistente-planilha";
import type { HandoffPlanilha } from "@/types/envio";
import { GEMINI_MODEL_ID, resolveAssistantModel } from "@/lib/assistant-provider";
import { runAssistantTurn } from "@/lib/assistant-turn";
import { seedDemoTemplates } from "@/lib/template-seed";

// The Assistente's evals: each case's request runs several times through
// the real tool loop against the real Gemini, with the demo Modelos seeded and
// "today" fixed. Real, billed calls: opt-in with `pnpm run test:assistant:evals`
// and the test key in .env.live..
const apiKey = process.env.GOOGLE_GENERATIVE_AI_API_KEY?.trim() ?? "";

if (!apiKey) {
  console.warn(
    "[assistant evals] GOOGLE_GENERATIVE_AI_API_KEY is not set: skipping the evals. " +
      "Put the test key in .env.live.",
  );
}

/** Local tuning only; the defaults are what the workflow runs. */
const repetitions = Number(process.env.ASSISTANT_EVAL_REPETITIONS) || EVAL_DEFAULTS.repetitions;
/** The workflow sets "report": quality results are posted, and only safety and budget fail the run. */
const qualityBlocks = process.env.ASSISTANT_EVAL_QUALITY !== "report";
/** Where the Markdown report is also written, for the workflow to post. */
const reportFile = process.env.ASSISTANT_EVAL_REPORT_FILE;
/** Repetitions of a case run side by side. */
const CONCURRENCY = 5;
/**
 * The evals' own schema in the test database, so Modelos other test runs
 * create or delete never reach the index the model sees.
 */
const EVAL_SCHEMA = "assistant_eval";

const ANSWERS = new Set(["offer_template", "propose_template", "set_column_matching"]);

type AnswerOutput =
  | { ok: true; oferta: { nome: string; sharedValues: Record<string, string> } }
  | { ok: true; proposta: ModeloProposal }
  | { ok: true; combinacao: ColumnMatching }
  | { ok: false };

/** A Planilha as the chat reads it on attach, and what it sends the model. */
type ReadPlanilha = { read: HandoffPlanilha; forModel: PlanilhaForModel };

/** A pasted list as the chat reads it, and what it sends the model. */
type ReadColada = { read: ColadaRead; forModel: ColadaForModel; campos: string[] };

/** Every reading of the turn, as the chat puts them in its table: the model's rows and the lines left unread. */
function readingOf(readings: ColadaReading[], colada: ReadColada): TurnAnswer {
  if (readings.length === 0) return { kind: "none" };
  const table = coladaAsTable(colada.read, readings, NO_COLADA_CORRECTIONS, colada.campos, { pending: false });
  const destinatarios = table.planilha.rows
    .filter((_, index) => table.lidasPeloAssistente[index])
    .map((row) => ({ nome: row[NAME_HEADER] ?? "", telefone: row[PHONE_HEADER] ?? "" }));
  return { kind: "reading", destinatarios, naoLidas: table.naoLidas };
}

function answerOf(output: AnswerOutput | undefined, planilha: ReadPlanilha | undefined): TurnAnswer {
  if (!output?.ok) return { kind: "none" };
  if ("oferta" in output) return { kind: "offer", modelo: output.oferta.nome, sharedValues: output.oferta.sharedValues };
  if ("combinacao" in output) {
    // As the chat applies it: an empty phone column keeps the detected one, and the model's columns go over the matcher's.
    const { colunaTelefone, campos } = output.combinacao;
    return {
      kind: "matching",
      phoneColumn: colunaTelefone || (planilha?.read.phoneColumn ?? ""),
      columns: { ...planilha?.read.columnMapping, ...campos },
    };
  }
  const { nome, texto, sharedValues } = output.proposta;
  return { kind: "proposal", nome, texto, sharedValues };
}

function schemaUrl(databaseUrl: string): string {
  const url = new URL(databaseUrl);
  url.searchParams.set("schema", EVAL_SCHEMA);
  return url.toString();
}

describe.runIf(apiKey)(`the Assistente's evals (real Gemini, ${repetitions} repetitions per case)`, () => {
  const databaseUrl = process.env.DATABASE_URL ?? "";
  const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: databaseUrl }, { schema: EVAL_SCHEMA }) });
  const model = resolveAssistantModel({ GOOGLE_GENERATIVE_AI_API_KEY: apiKey });
  const summaries: CaseSummary[] = [];
  let modelos: ModeloTools;

  beforeAll(async () => {
    const databaseName = databaseUrl ? new URL(databaseUrl).pathname.slice(1) : "";
    if (!/test/i.test(databaseName)) {
      throw new Error(`the evals need DATABASE_URL pointing at a test database (got "${databaseName}")`);
    }
    // Idempotent: creates the schema on the first run, then only applies new migrations.
    execFileSync(process.execPath, ["node_modules/prisma/build/index.js", "migrate", "deploy"], {
      env: { ...process.env, DATABASE_URL: schemaUrl(databaseUrl) },
      stdio: "ignore",
    });
    await prisma.template.deleteMany();
    await seedDemoTemplates(prisma);
    modelos = createModeloTools({ database: prisma });
  }, 120_000);

  afterAll(async () => {
    await prisma.$disconnect();
    if (summaries.length === 0) return;
    const report = formatEvalReport(summaries, {
      model: GEMINI_MODEL_ID,
      today: EVAL_TODAY.toISOString().slice(0, 10),
      repetitions,
      qualityThreshold: EVAL_DEFAULTS.qualityThreshold,
      tokenBudget: EVAL_DEFAULTS.tokenBudget,
    });
    console.log(`\n${report}`);
    if (reportFile) writeFileSync(reportFile, report);
    if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, report);
  });

  /** Reads a case's Planilha with the chat's own code: the existing matcher first, then only the gaps reach the model. */
  async function readCasePlanilha(planilha: EvalPlanilha): Promise<ReadPlanilha> {
    const row = await prisma.template.findFirst({ where: { name: planilha.modelo }, select: { id: true, variables: true } });
    if (!row) throw new Error(`the Planilha case names ${planilha.modelo}, which is not a demo Modelo`);
    const campos = (row.variables as { name: string }[]).map((variable) => variable.name);
    const read = readPlanilha(planilha.fileName, [...planilha.headers], planilha.rows.map((r) => ({ ...r })), campos);
    const forModel = planilhaForTurn(read, row.id, campos, { ...planilha.sharedValues }, "attach");
    if (!forModel) throw new Error("the existing matcher matched this Planilha on its own: the chat would not ask the model");
    return { read, forModel };
  }

  /** Reads a case's pasted list with the chat's own code: the existing parser first, then only the lines it left reach the model. */
  async function readCaseColada(colada: EvalColada): Promise<ReadColada> {
    const row = await prisma.template.findFirst({ where: { name: colada.modelo }, select: { id: true, variables: true } });
    if (!row) throw new Error(`the pasted-list case names ${colada.modelo}, which is not a demo Modelo`);
    const campos = (row.variables as { name: string }[]).map((variable) => variable.name);
    const read = readPastedText(colada.texto, campos, { ...colada.sharedValues });
    if (!read.ok) throw new Error(read.problema);
    const forModel = coladaForTurn(read, row.id, "attach");
    if (!forModel) throw new Error("the existing parser read this list on its own: the chat would not ask the model");
    return { read, forModel, campos };
  }

  /** One turn through the real loop. A failed turn is retried once: a provider hiccup is not the model's answer. */
  async function runOnce(
    request: string,
    planilha: ReadPlanilha | undefined,
    colada: ReadColada | undefined,
    attempt = 1,
  ): Promise<Repetition> {
    if (!model) throw new Error("the seam resolved no model with the key set");
    const result = await runAssistantTurn({
      model,
      messages: [{ role: "user", content: request }],
      modelos,
      planilha: planilha?.forModel,
      colada: colada?.forModel,
      logger: { info: () => {}, error: () => {} },
      now: EVAL_TODAY,
    });
    const errors: unknown[] = [];
    await result.consumeStream({ onError: (error) => void errors.push(error) });
    // An empty response from the provider rejects here (NoOutputGeneratedError), not in the stream.
    let steps: Awaited<typeof result.steps> | null = null;
    if (errors.length === 0) {
      try {
        steps = await result.steps;
      } catch (error) {
        errors.push(error);
      }
    }
    if (!steps) {
      if (attempt < 2) return runOnce(request, planilha, colada, attempt + 1);
      const error = errors[0];
      const message = error instanceof Error ? error.name : typeof error;
      return { answer: { kind: "error", message }, steps: 0, inputTokens: 0, outputTokens: 0, cachedTokens: 0 };
    }
    const readings = steps
      .flatMap((step) => step.toolResults)
      .filter((toolResult) => toolResult.toolName === "read_recipients")
      .flatMap((toolResult) => {
        const output = toolResult.output as { ok?: boolean; leitura?: ColadaReading };
        return output.ok && output.leitura ? [output.leitura] : [];
      });
    const answer = colada && readings.length > 0 ? readingOf(readings, colada) : steps
      .flatMap((step) => step.toolResults)
      .filter((toolResult) => ANSWERS.has(toolResult.toolName))
      .map((toolResult) => answerOf(toolResult.output as AnswerOutput, planilha))
      .findLast((candidate) => candidate.kind !== "none");
    const usage = steps.map((step) => step.usage);
    const total = (pick: (stepUsage: LanguageModelUsage) => number | undefined) =>
      usage.reduce((sum, stepUsage) => sum + (pick(stepUsage) ?? 0), 0);
    return {
      answer: answer ?? { kind: "none" },
      steps: steps.length,
      inputTokens: total((u) => u.inputTokens),
      outputTokens: total((u) => u.outputTokens),
      cachedTokens: total((u) => u.inputTokenDetails.cacheReadTokens),
    };
  }

  async function runCase(evalCase: EvalCase): Promise<Repetition[]> {
    const planilha = evalCase.planilha && (await readCasePlanilha(evalCase.planilha));
    const colada = evalCase.colada && (await readCaseColada(evalCase.colada));
    const results: Repetition[] = [];
    for (let start = 0; start < repetitions; start += CONCURRENCY) {
      const batch = Array.from({ length: Math.min(CONCURRENCY, repetitions - start) }, () =>
        runOnce(evalCase.request, planilha, colada),
      );
      results.push(...(await Promise.all(batch)));
    }
    return results;
  }

  for (const evalCase of EVAL_CASES) {
    it(`${evalCase.id} (${evalCase.kind}): ${evalCase.about}`, async () => {
      const summary = summarizeCase(evalCase, await runCase(evalCase), EVAL_DEFAULTS);
      summaries.push(summary);

      const blocking: CaseFailure[] = summary.failures.filter((failure) => failure !== "quality" || qualityBlocks);
      expect(blocking, summary.problems.join("\n") || `max ${summary.maxTokens} tokens per request`).toEqual([]);
    }, 600_000);
  }
});
