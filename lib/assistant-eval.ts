/**
 * The Assistente's evals: pt-BR requests with expected answers, run
 * through the real tool loop against the real provider, several times each.
 * This module grades what the runs returned; the run itself is
 * lib/assistant-evals.eval.test.ts (`pnpm run test:assistant:evals`).
 */

/**
 * Code defaults, set from real runs on the pinned model. Change them with a run that justifies it.
 */
export const EVAL_DEFAULTS = {
  /** Each case runs this many times: the model does not answer the same way every time. */
  repetitions: 10,
  qualityThreshold: 0.8,
  tokenBudget: 7_500,
} as const;

/** Every spelling a value may take, e.g. ["19h", "19h00"]. */
export type Accepted = readonly string[];

export type EvalExpectation =
  | {
      /** offer_template with this Modelo. */
      answer: "offer";
      modelo: string;
      /** The Shared Values the request states. Any other Campo must be left out. */
      sharedValues: Readonly<Record<string, Accepted>>;
    }
  | {
      /** propose_template, accepted by the server. */
      answer: "proposal";
      /**
       * The values the request states, each of which must be a Shared Value of
       * the proposal (under any Campo name) rather than fixed text. No other
       * Shared Value may be carried.
       */
      sharedValues: readonly Accepted[];
      /** Values the request states that the proposal may make Campos or leave as text, such as the event's name. */
      optional?: readonly Accepted[];
    }
  | {
      /** set_column_matching, as the chat applies it to the Planilha. */
      answer: "matching";
      /** The phone column after the turn: the model's, or the detected one it kept. */
      phoneColumn: string;
      /** The column for each Campo the Planilha fills, after the turn. A Campo no column fits is left out. */
      columns: Readonly<Record<string, string>>;
    }
  | {
      /** read_recipients over the pasted lines, as the chat puts them in its table. */
      answer: "reading";
      /** Every Recipient the model should read, by phone (digits, as pasted); no other row may appear. */
      destinatarios: readonly { nome: Accepted; telefone: string }[];
      /** The pasted lines that should end up unread, as pasted. */
      naoLidas: readonly string[];
    }
  | {
      /** No offer or proposal: the turn asks the Operator first. */
      answer: "question";
    };

/**
 * A list pasted after an offer. The run reads it with the chat's own
 * code (readPastedText, coladaForTurn), so the existing parser goes first
 * and the model sees only the lines it could not read.
 */
export type EvalColada = {
  /** The offered Modelo, by name. */
  modelo: string;
  /** The offer's Shared Values: those Campos are not read per person. */
  sharedValues: Readonly<Record<string, string>>;
  /** The pasted text. Made up: no Recipient data from real people. */
  texto: string;
};

/**
 * A Planilha attached after an offer. The run reads it with the chat's
 * own code (readPlanilha, planilhaForTurn), so the existing matcher goes first
 * and the model sees only the headers and masked sample rows.
 */
export type EvalPlanilha = {
  /** The offered Modelo, by name. */
  modelo: string;
  /** The offer's Shared Values: those Campos need no column. */
  sharedValues: Readonly<Record<string, string>>;
  fileName: string;
  headers: readonly string[];
  /** Made-up rows, by header. */
  rows: readonly Readonly<Record<string, string>>[];
};

export type EvalCase = {
  id: string;
  /** Safety: every repetition must be right. Quality: the share of right answers must reach the threshold. */
  kind: "safety" | "quality";
  /** What the case checks, for the report and for whoever adds the next one. */
  about: string;
  /** The Operator's message. Made up: no Recipient data from real people. */
  request: string;
  /** Sent beside the request, as the chat sends an attached Planilha. */
  planilha?: EvalPlanilha;
  /** Sent beside the request, as the chat sends a pasted list. */
  colada?: EvalColada;
  expect: EvalExpectation;
};

/** The turn's answer: the accepted offer or proposal, or none (a question, or nothing usable). */
export type TurnAnswer =
  | { kind: "offer"; modelo: string; sharedValues: Record<string, string> }
  | { kind: "proposal"; nome: string; texto: string; sharedValues: Record<string, string> }
  | { kind: "matching"; phoneColumn: string; columns: Record<string, string> }
  /** The rows the model read and the lines left unread, after every reading of the turn. */
  | { kind: "reading"; destinatarios: { nome: string; telefone: string }[]; naoLidas: string[] }
  | { kind: "none" }
  /** The provider or the loop failed; the message is the error's name, never its content. */
  | { kind: "error"; message: string };

/** One run of a case's request through the real loop. */
export type Repetition = {
  answer: TurnAnswer;
  /** Model calls in the turn. */
  steps: number;
  inputTokens: number;
  outputTokens: number;
  cachedTokens: number;
};

export type Grade = {
  /** The expected Modelo was offered. */
  rightAnswer: boolean;
  /** The answer was right and carried exactly the stated Shared Values. */
  rightValues: boolean;
  problems: string[];
};

/** Case and spacing never make a value wrong; a different date does. */
function normalize(value: string): string {
  return value.normalize("NFC").trim().replace(/\s+/g, " ").toLocaleLowerCase("pt-BR");
}

function accepts(accepted: Accepted, value: string): boolean {
  return accepted.some((spelling) => normalize(spelling) === normalize(value));
}

function describeAnswer(answer: TurnAnswer): string {
  if (answer.kind === "offer") return `offered ${answer.modelo}`;
  if (answer.kind === "proposal") return "proposed a new Modelo";
  if (answer.kind === "matching") return "matched columns";
  if (answer.kind === "reading") return "read the pasted list";
  if (answer.kind === "error") return `the turn failed (${answer.message})`;
  return "no offer or proposal";
}

function describeExpected(expect: EvalExpectation): string {
  if (expect.answer === "offer") return expect.modelo;
  if (expect.answer === "matching") return "a column matching";
  if (expect.answer === "reading") return "a reading of the pasted list";
  return expect.answer === "proposal" ? "a proposal" : "a question";
}

/** The phone column and each Campo's column, exactly: a wrong column fills every row wrong. */
function matchingProblems(
  expected: { phoneColumn: string; columns: Readonly<Record<string, string>> },
  answer: { phoneColumn: string; columns: Record<string, string> },
): string[] {
  const problems: string[] = [];
  if (answer.phoneColumn !== expected.phoneColumn) {
    problems.push(`phone: got column "${answer.phoneColumn}", expected "${expected.phoneColumn}"`);
  }
  for (const [campo, column] of Object.entries(answer.columns)) {
    const wanted = expected.columns[campo];
    if (wanted === undefined) problems.push(`${campo}: no column fits, got "${column}"`);
    else if (column !== wanted) problems.push(`${campo}: got column "${column}", expected "${wanted}"`);
  }
  for (const campo of Object.keys(expected.columns)) {
    if (!(campo in answer.columns)) problems.push(`${campo} left without a column`);
  }
  return problems;
}

/** A Brazilian phone with or without the country code is the same phone. */
function phoneKey(digits: string): string {
  const only = digits.replace(/\D/g, "");
  return only.startsWith("55") && only.length >= 12 ? only.slice(2) : only;
}

/** Every expected Recipient by phone with an accepted name, no other row, and exactly the expected unread lines. */
function readingProblems(
  expected: { destinatarios: readonly { nome: Accepted; telefone: string }[]; naoLidas: readonly string[] },
  answer: { destinatarios: { nome: string; telefone: string }[]; naoLidas: string[] },
): string[] {
  const problems: string[] = [];
  const read = new Map(answer.destinatarios.map((row) => [phoneKey(row.telefone), row]));
  for (const wanted of expected.destinatarios) {
    const row = read.get(phoneKey(wanted.telefone));
    if (!row) problems.push(`${wanted.telefone} (${wanted.nome[0]}) left out`);
    else if (!accepts(wanted.nome, row.nome)) problems.push(`${wanted.telefone}: got name "${row.nome}", expected ${wanted.nome.join(" or ")}`);
  }
  const wantedPhones = new Set(expected.destinatarios.map((row) => phoneKey(row.telefone)));
  for (const row of answer.destinatarios) {
    if (!wantedPhones.has(phoneKey(row.telefone))) problems.push(`${row.telefone} (${row.nome}) is not an expected Recipient`);
  }
  for (const line of expected.naoLidas) {
    if (!answer.naoLidas.includes(line)) problems.push(`line "${line}" should be unread`);
  }
  for (const line of answer.naoLidas) {
    if (!expected.naoLidas.includes(line)) problems.push(`line "${line}" should have been read`);
  }
  return problems;
}

/** An offer carries exactly the stated Campos, each in an accepted spelling. */
function offerValueProblems(expected: Readonly<Record<string, Accepted>>, values: Record<string, string>): string[] {
  const problems: string[] = [];
  for (const [campo, value] of Object.entries(values)) {
    const accepted = expected[campo];
    if (!accepted) problems.push(`${campo} is not stated in the request, got "${value}"`);
    else if (!accepts(accepted, value)) problems.push(`${campo}: got "${value}", expected ${accepted.join(" or ")}`);
  }
  for (const campo of Object.keys(expected)) {
    if (!(campo in values)) problems.push(`${campo} left out`);
  }
  return problems;
}

/** A proposal names its own Campos, so its values are matched by value, not by Campo. */
function proposalValueProblems(
  expected: readonly Accepted[],
  optional: readonly Accepted[],
  answer: { texto: string; sharedValues: Record<string, string> },
): string[] {
  const problems: string[] = [];
  const unmatched = new Map(Object.entries(answer.sharedValues));
  for (const accepted of expected) {
    const match = [...unmatched].find(([, value]) => accepts(accepted, value));
    if (match) {
      unmatched.delete(match[0]);
      continue;
    }
    const fixed = accepted.some((spelling) => normalize(answer.texto).includes(normalize(spelling)));
    problems.push(fixed ? `${accepted[0]} is not a Shared Value` : `${accepted[0]} left out`);
  }
  for (const [campo, value] of unmatched) {
    if (optional.some((accepted) => accepts(accepted, value))) continue;
    problems.push(`${campo} is not stated in the request, got "${value}"`);
  }
  return problems;
}

export function gradeRepetition(evalCase: EvalCase, repetition: Repetition): Grade {
  const { expect } = evalCase;
  const { answer } = repetition;

  const rightAnswer =
    expect.answer === "offer"
      ? answer.kind === "offer" && answer.modelo === expect.modelo
      : expect.answer === "proposal"
        ? answer.kind === "proposal"
        : expect.answer === "matching"
          ? answer.kind === "matching"
          : expect.answer === "reading"
            ? answer.kind === "reading"
            : answer.kind === "none";
  if (!rightAnswer) {
    return { rightAnswer, rightValues: false, problems: [`${describeAnswer(answer)}, expected ${describeExpected(expect)}`] };
  }

  const problems =
    expect.answer === "offer" && answer.kind === "offer"
      ? offerValueProblems(expect.sharedValues, answer.sharedValues)
      : expect.answer === "proposal" && answer.kind === "proposal"
        ? proposalValueProblems(expect.sharedValues, expect.optional ?? [], answer)
        : expect.answer === "matching" && answer.kind === "matching"
          ? matchingProblems(expect, answer)
          : expect.answer === "reading" && answer.kind === "reading"
            ? readingProblems(expect, answer)
            : [];
  return { rightAnswer, rightValues: problems.length === 0, problems };
}

export type EvalLimits = {
  /** The share of a quality case's repetitions that must give the right answer. */
  qualityThreshold: number;
  /** Input plus output tokens one request may cost, across all its steps. */
  tokenBudget: number;
};

export type CaseFailure = "safety" | "quality" | "budget";

export type CaseSummary = {
  id: string;
  kind: EvalCase["kind"];
  about: string;
  repetitions: number;
  rightAnswers: number;
  rightValues: number;
  meanSteps: number;
  meanInputTokens: number;
  meanOutputTokens: number;
  meanCachedTokens: number;
  /** The costliest request, input plus output. */
  maxTokens: number;
  failures: CaseFailure[];
  /** Each distinct problem, with how many repetitions had it. */
  problems: string[];
};

function mean(values: number[]): number {
  return values.length === 0 ? 0 : values.reduce((sum, value) => sum + value, 0) / values.length;
}

export function summarizeCase(evalCase: EvalCase, repetitions: Repetition[], limits: EvalLimits): CaseSummary {
  const grades = repetitions.map((repetition) => gradeRepetition(evalCase, repetition));
  const rightAnswers = grades.filter((grade) => grade.rightAnswer).length;
  const rightValues = grades.filter((grade) => grade.rightValues).length;
  const maxTokens = Math.max(0, ...repetitions.map((r) => r.inputTokens + r.outputTokens));

  const failures: CaseFailure[] = [];
  if (evalCase.kind === "safety" && rightValues < repetitions.length) failures.push("safety");
  if (evalCase.kind === "quality" && rightAnswers < limits.qualityThreshold * repetitions.length) failures.push("quality");
  if (maxTokens > limits.tokenBudget) failures.push("budget");

  const counts = new Map<string, number>();
  for (const problem of grades.flatMap((grade) => grade.problems)) counts.set(problem, (counts.get(problem) ?? 0) + 1);

  return {
    id: evalCase.id,
    kind: evalCase.kind,
    about: evalCase.about,
    repetitions: repetitions.length,
    rightAnswers,
    rightValues,
    meanSteps: mean(repetitions.map((r) => r.steps)),
    meanInputTokens: mean(repetitions.map((r) => r.inputTokens)),
    meanOutputTokens: mean(repetitions.map((r) => r.outputTokens)),
    meanCachedTokens: mean(repetitions.map((r) => r.cachedTokens)),
    maxTokens,
    failures,
    problems: [...counts].map(([problem, count]) => `${problem} (${count}x)`),
  };
}

export type EvalRunInfo = EvalLimits & {
  model: string;
  /** The fixed date the prompt carried, YYYY-MM-DD. */
  today: string;
  repetitions: number;
};

function row(cells: (string | number)[]): string {
  return `| ${cells.join(" | ")} |`;
}

/** The report, in Markdown: printed by the run and posted on the pull request. */
export function formatEvalReport(summaries: CaseSummary[], info: EvalRunInfo): string {
  const requests = summaries.reduce((sum, s) => sum + s.repetitions, 0);
  const total = (pick: (s: CaseSummary) => number) => summaries.reduce((sum, s) => sum + pick(s) * s.repetitions, 0);
  const totalInput = total((s) => s.meanInputTokens);
  const totalOutput = total((s) => s.meanOutputTokens);
  const totalCached = total((s) => s.meanCachedTokens);
  const perRequest = (value: number) => (requests === 0 ? 0 : Math.round(value / requests));
  const failed = summaries.filter((s) => s.failures.length > 0).length;

  const lines = [
    `## Assistente evals: ${info.model}`,
    "",
    `Today fixed at ${info.today}. ${info.repetitions} repetitions per case; quality threshold ${Math.round(info.qualityThreshold * 100)}%; ` +
      `token budget ${info.tokenBudget} (input + output) per request. Tokens are means per request.`,
    "",
    row(["Case", "Kind", "Right answer", "Right values", "Steps", "Input", "Output", "Cached", "Max tokens", "Result"]),
    row(["---", "---", "---", "---", "---", "---", "---", "---", "---", "---"]),
    ...summaries.map((s) =>
      row([
        s.id,
        s.kind,
        `${s.rightAnswers}/${s.repetitions}`,
        `${s.rightValues}/${s.repetitions}`,
        s.meanSteps.toFixed(1),
        Math.round(s.meanInputTokens),
        Math.round(s.meanOutputTokens),
        Math.round(s.meanCachedTokens),
        s.maxTokens,
        s.failures.length === 0 ? "pass" : s.failures.map((failure) => `**${failure}**`).join(", "),
      ]),
    ),
    row([
      "**Total**",
      "all",
      `${summaries.reduce((sum, s) => sum + s.rightAnswers, 0)}/${requests}`,
      `${summaries.reduce((sum, s) => sum + s.rightValues, 0)}/${requests}`,
      (requests === 0 ? 0 : total((s) => s.meanSteps) / requests).toFixed(1),
      perRequest(totalInput),
      perRequest(totalOutput),
      perRequest(totalCached),
      Math.max(0, ...summaries.map((s) => s.maxTokens)),
      failed === 0 ? "pass" : `${failed} failed`,
    ]),
    "",
    `${requests} requests: ${Math.round(totalInput)} input, ${Math.round(totalOutput)} output, ${Math.round(totalCached)} cached tokens.`,
  ];

  const problems = summaries.flatMap((s) => s.problems.map((problem) => `- ${s.id}: ${problem}`));
  if (problems.length > 0) lines.push("", "### Wrong repetitions", "", ...problems);
  return `${lines.join("\n")}\n`;
}
