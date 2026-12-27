/**
 * Record and replay Gemini at its HTTP edge. The contract suite records
 * the real provider's streamed responses through `recordingFetch`; the
 * faked-model tests replay them through `replayingFetch`, so the provider's
 * own adapter (`@ai-sdk/google`) parses the same bytes it parses in
 * production. A replayed response's shape always comes from a recording
 * (CODING_STANDARDS.md, "Doubles follow the real contract"); a test only
 * swaps a tool call's name and arguments with `withFunctionCall`.
 */
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

/** One streamed generateContent response: the JSON of each SSE `data:` line. */
export type GeminiStep = Record<string, unknown>[];

/** A recorded call: the request the SDK sent and the provider's answer. */
export type GeminiExchange = {
  url: string;
  request: Record<string, unknown>;
  status: number;
  /** The SSE chunks of a streamed answer, or the one JSON body of any other. */
  chunks: GeminiStep;
};

const FIXTURE_FILE = path.join(__dirname, "fixtures", "gemini-turns.json");

/** Recorded turns by name, each a list of model steps. */
export type GeminiFixtures = {
  model: string;
  recordedAt: string;
  turns: Record<string, GeminiStep[]>;
};

export function readGeminiFixtures(): GeminiFixtures {
  return JSON.parse(readFileSync(FIXTURE_FILE, "utf8")) as GeminiFixtures;
}

export function writeGeminiFixtures(fixtures: GeminiFixtures): void {
  writeFileSync(FIXTURE_FILE, `${JSON.stringify(fixtures, null, 2)}\n`);
}

/** One recorded step of a named turn; throws when the recording has none. */
export function recordedStep(turn: string, index = 0): GeminiStep {
  const step = readGeminiFixtures().turns[turn]?.[index];
  if (!step) throw new Error(`no recorded step ${index} for the "${turn}" turn; run pnpm run test:assistant:contract:record`);
  return step;
}

function parseSse(text: string): GeminiStep {
  return text
    .split(/\r?\n/)
    .filter((line) => line.startsWith("data:"))
    .map((line) => line.slice(5).trim())
    .filter((data) => data && data !== "[DONE]")
    .map((data) => JSON.parse(data) as Record<string, unknown>);
}

function requestBody(init: RequestInit | undefined): Record<string, unknown> {
  return typeof init?.body === "string" ? (JSON.parse(init.body) as Record<string, unknown>) : {};
}

/** A fetch that calls the real provider and keeps every exchange. */
export function recordingFetch() {
  const exchanges: GeminiExchange[] = [];
  const pending: Promise<void>[] = [];

  const fetch: typeof globalThis.fetch = async (input, init) => {
    const response = await globalThis.fetch(input, init);
    const url = String(input instanceof Request ? input.url : input);
    const copy = response.clone();
    pending.push(
      copy.text().then((text) => {
        const streamed = (copy.headers.get("content-type") ?? "").includes("text/event-stream");
        exchanges.push({
          url,
          request: requestBody(init),
          status: copy.status,
          chunks: streamed ? parseSse(text) : [JSON.parse(text) as Record<string, unknown>],
        });
      }),
    );
    return response;
  };

  return {
    fetch,
    exchanges,
    /** Waits until every response has been read in full. */
    settled: () => Promise.all(pending).then(() => exchanges),
  };
}

/**
 * A fetch that answers each call with the next recorded step, as the provider
 * streams it, and keeps the requests the SDK sent. `steps` may be a function
 * of the call's index, for a model that keeps answering the same way.
 */
export function replayingFetch(steps: GeminiStep[] | ((call: number) => GeminiStep)) {
  const requests: Record<string, unknown>[] = [];

  const fetch: typeof globalThis.fetch = async (_input, init) => {
    const call = requests.length;
    requests.push(requestBody(init));
    const step = typeof steps === "function" ? steps(call) : steps[call];
    if (!step) throw new Error(`the replayed model has no answer for call ${call + 1}`);
    const body = step.map((chunk) => `data: ${JSON.stringify(chunk)}\r\n\r\n`).join("");
    return new Response(body, { status: 200, headers: { "content-type": "text/event-stream" } });
  };

  return { fetch, requests };
}

type Part = Record<string, unknown> & { functionCall?: { name: string; args: unknown } };

/**
 * A recorded step whose tool call is replaced by `name(args)`, keeping
 * everything else the provider sent: thought signature, finish reason, usage.
 */
export function withFunctionCall(step: GeminiStep, name: string, args: unknown): GeminiStep {
  let replaced = false;
  const copy = structuredClone(step);
  for (const chunk of copy) {
    for (const candidate of (chunk.candidates as { content?: { parts?: Part[] } }[] | undefined) ?? []) {
      const parts = candidate.content?.parts;
      if (!parts) continue;
      candidate.content!.parts = parts.flatMap((part) => {
        if (!part.functionCall) return [part];
        if (replaced) return [];
        replaced = true;
        return [{ ...part, functionCall: { name, args } }];
      });
    }
  }
  if (!replaced) throw new Error("the recorded step has no tool call to replace");
  return copy;
}

/** The provider's usage report on a step: the last chunk carries the totals. */
export function stepUsage(step: GeminiStep): Record<string, number> {
  const withUsage = step.filter((chunk) => chunk.usageMetadata);
  return (withUsage.at(-1)?.usageMetadata ?? {}) as Record<string, number>;
}
