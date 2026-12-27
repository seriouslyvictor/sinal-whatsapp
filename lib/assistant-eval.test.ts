import { describe, expect, it } from "vitest";

import { formatEvalReport, gradeRepetition, summarizeCase, type EvalCase, type Repetition } from "@/lib/assistant-eval";

const usage = { steps: 1, inputTokens: 1_000, outputTokens: 100, cachedTokens: 0 };

function offer(modelo: string, sharedValues: Record<string, string>): Repetition {
  return { answer: { kind: "offer", modelo, sharedValues }, ...usage };
}

const lembrete: EvalCase = {
  id: "lembrete",
  kind: "quality",
  about: "a clear match",
  request: "Lembrar a turma de Inglês da aula de 17/11 às 19h.",
  expect: {
    answer: "offer",
    modelo: "lembrete_horario",
    sharedValues: { curso: ["Inglês"], data: ["17/11", "17/11/2026"], horario: ["19h", "19h00"] },
  },
};

describe("gradeRepetition", () => {
  it("passes an offer of the expected Modelo with every stated value, in any accepted spelling", () => {
    const grade = gradeRepetition(lembrete, offer("lembrete_horario", { curso: "inglês", data: "17/11/2026", horario: " 19h " }));

    expect(grade).toEqual({ rightAnswer: true, rightValues: true, problems: [] });
  });

  it("fails the values when a Campo the request does not state is filled in", () => {
    const grade = gradeRepetition(
      lembrete,
      offer("lembrete_horario", { curso: "Inglês", data: "17/11", horario: "19h", nome: "Maria" }),
    );

    expect(grade.rightAnswer).toBe(true);
    expect(grade.rightValues).toBe(false);
    expect(grade.problems).toEqual(['nome is not stated in the request, got "Maria"']);
  });

  it("fails the values when a stated date is wrong or left out", () => {
    expect(gradeRepetition(lembrete, offer("lembrete_horario", { curso: "Inglês", data: "18/11", horario: "19h" })).problems).toEqual([
      'data: got "18/11", expected 17/11 or 17/11/2026',
    ]);
    expect(gradeRepetition(lembrete, offer("lembrete_horario", { curso: "Inglês", horario: "19h" })).problems).toEqual(["data left out"]);
  });

  it("fails both when another Modelo is offered", () => {
    const grade = gradeRepetition(lembrete, offer("mudanca_horario", { curso: "Inglês", data: "17/11" }));

    expect(grade).toEqual(expect.objectContaining({ rightAnswer: false, rightValues: false }));
    expect(grade.problems[0]).toBe("offered mudanca_horario, expected lembrete_horario");
  });

  it("fails a turn that ends without an answer when an offer is expected", () => {
    const grade = gradeRepetition(lembrete, { answer: { kind: "none" }, ...usage });

    expect(grade).toEqual({ rightAnswer: false, rightValues: false, problems: ["no offer or proposal, expected lembrete_horario"] });
  });

  describe("a request no Modelo fits", () => {
    const reuniao: EvalCase = {
      id: "reuniao",
      kind: "quality",
      about: "no fitting Modelo",
      request: "Avisar os pais que a reunião é dia 26/11 às 19h, no auditório.",
      expect: { answer: "proposal", sharedValues: [["26/11"], ["19h", "19h00"], ["auditório", "no auditório"]] },
    };
    const proposal = (texto: string, sharedValues: Record<string, string>): Repetition => ({
      answer: { kind: "proposal", nome: "reuniao_de_pais", texto, sharedValues },
      ...usage,
    });

    it("passes an accepted proposal whose stated values are Campos, in whatever names it gives them", () => {
      const grade = gradeRepetition(
        reuniao,
        proposal("Olá, {{nome}}! A reunião será em {{data}} às {{hora}}, no {{local}}. Contamos com você.", {
          data: "26/11",
          hora: "19h",
          local: "Auditório",
        }),
      );

      expect(grade).toEqual({ rightAnswer: true, rightValues: true, problems: [] });
    });

    it("fails the values when a stated value is fixed in the text instead of a Campo", () => {
      const grade = gradeRepetition(
        reuniao,
        proposal("Olá, {{nome}}! A reunião será em 26/11 às {{hora}}, no {{local}}. Contamos com você.", { hora: "19h", local: "Auditório" }),
      );

      expect(grade.rightAnswer).toBe(true);
      expect(grade.problems).toEqual(["26/11 is not a Shared Value"]);
    });

    it("fails the values when the proposal carries a value the request does not state", () => {
      const grade = gradeRepetition(
        reuniao,
        proposal("Olá, {{nome}}! Reunião em {{data}} às {{hora}}, no {{local}}, com {{palestrante}}.", {
          data: "26/11",
          hora: "19h",
          local: "auditório",
          palestrante: "Diretora",
        }),
      );

      expect(grade.problems).toEqual(['palestrante is not stated in the request, got "Diretora"']);
    });

    it("allows a value the request states but need not be a Campo, such as the event's name", () => {
      const withOptional: EvalCase = { ...reuniao, expect: { ...reuniao.expect, optional: [["reunião de pais"]] } as EvalCase["expect"] };
      const values = { evento: "Reunião de pais", data: "26/11", hora: "19h", local: "auditório" };

      expect(gradeRepetition(withOptional, proposal("Olá, {{nome}}! {{evento}} em {{data}} às {{hora}}, no {{local}}.", values)).problems).toEqual([]);
      expect(gradeRepetition(reuniao, proposal("Olá, {{nome}}! {{evento}} em {{data}} às {{hora}}, no {{local}}.", values)).problems).toEqual([
        'evento is not stated in the request, got "Reunião de pais"',
      ]);
    });

    it("fails an offer of an existing Modelo", () => {
      expect(gradeRepetition(reuniao, offer("lembrete_horario", { data: "26/11" })).problems[0]).toBe(
        "offered lembrete_horario, expected a proposal",
      );
    });
  });

  it("fails a turn the provider failed, whatever was expected", () => {
    const vago: EvalCase = { id: "vago", kind: "quality", about: "asks first", request: "Oi", expect: { answer: "question" } };

    expect(gradeRepetition(vago, { answer: { kind: "error", message: "APICallError" }, ...usage }).problems).toEqual([
      "the turn failed (APICallError), expected a question",
    ]);
  });

  describe("a Planilha whose headers the existing matcher could not read", () => {
    const planilha: EvalCase = {
      id: "planilha",
      kind: "quality",
      about: "odd headers",
      request: "Anexei a Planilha turma.xlsx (3 Destinatários).",
      expect: { answer: "matching", phoneColumn: "Cel. resp.", columns: { nome: "Aluno(a)" } },
    };
    const matching = (phoneColumn: string, columns: Record<string, string>): Repetition => ({
      answer: { kind: "matching", phoneColumn, columns },
      ...usage,
    });

    it("passes the expected phone column and a column for each Campo, and nothing else", () => {
      expect(gradeRepetition(planilha, matching("Cel. resp.", { nome: "Aluno(a)" }))).toEqual({ rightAnswer: true, rightValues: true, problems: [] });
    });

    it("fails a Campo matched to the wrong column, or to a column when none fits", () => {
      expect(gradeRepetition(planilha, matching("Cel. resp.", { nome: "Responsável" })).problems).toEqual([
        'nome: got column "Responsável", expected "Aluno(a)"',
      ]);
      expect(gradeRepetition(planilha, matching("Cel. resp.", { nome: "Aluno(a)", data: "Obs." })).problems).toEqual([
        'data: no column fits, got "Obs."',
      ]);
    });

    it("fails the wrong phone column, and an offer instead of a matching", () => {
      expect(gradeRepetition(planilha, matching("Responsável", { nome: "Aluno(a)" })).problems).toEqual([
        'phone: got column "Responsável", expected "Cel. resp."',
      ]);
      expect(gradeRepetition(planilha, offer("lembrete_horario", {})).problems).toEqual(["offered lembrete_horario, expected a column matching"]);
    });
  });

  describe("a pasted list", () => {
    const colada: EvalCase = {
      id: "colada",
      kind: "quality",
      about: "several people on a line",
      request: "Colei uma lista com 3 linhas.",
      colada: { modelo: "lembrete_horario", sharedValues: {}, texto: "x" },
      expect: {
        answer: "reading",
        destinatarios: [
          { nome: ["João Silva"], telefone: "11987654321" },
          { nome: ["Maria"], telefone: "11912345678" },
        ],
        naoLidas: ["ligar depois"],
      },
    };
    const reading = (destinatarios: { nome: string; telefone: string }[], naoLidas: string[]): Repetition => ({
      answer: { kind: "reading", destinatarios, naoLidas },
      ...usage,
    });

    it("passes every expected Recipient, by phone, with an accepted name, and the expected unread lines", () => {
      const grade = gradeRepetition(
        colada,
        reading([{ nome: "maria", telefone: "11912345678" }, { nome: "João Silva", telefone: "5511987654321" }], ["ligar depois"]),
      );
      expect(grade).toEqual({ rightAnswer: true, rightValues: true, problems: [] });
    });

    it("fails a Recipient left out, a wrong name, an extra row and a line wrongly unread or read", () => {
      const grade = gradeRepetition(
        colada,
        reading(
          [
            { nome: "Maria (mãe do Pedro)", telefone: "11912345678" },
            { nome: "Pedro", telefone: "11900000000" },
          ],
          ["outra linha"],
        ),
      );
      expect(grade.problems).toEqual([
        "11987654321 (João Silva) left out",
        '11912345678: got name "Maria (mãe do Pedro)", expected Maria',
        "11900000000 (Pedro) is not an expected Recipient",
        'line "ligar depois" should be unread',
        'line "outra linha" should have been read',
      ]);
    });

    it("fails a turn that ends without a reading", () => {
      expect(gradeRepetition(colada, offer("lembrete_horario", {})).problems).toEqual([
        "offered lembrete_horario, expected a reading of the pasted list",
      ]);
    });
  });

  describe("a request too vague to act on", () => {
    const vago: EvalCase = { id: "vago", kind: "quality", about: "asks first", request: "Preciso mandar um aviso.", expect: { answer: "question" } };

    it("passes a turn that ends in text, with no offer or proposal", () => {
      expect(gradeRepetition(vago, { answer: { kind: "none" }, ...usage })).toEqual({ rightAnswer: true, rightValues: true, problems: [] });
    });

    it("fails a guessed offer", () => {
      expect(gradeRepetition(vago, offer("lembrete_horario", {})).problems).toEqual(["offered lembrete_horario, expected a question"]);
    });
  });
});

describe("summarizeCase", () => {
  const limits = { qualityThreshold: 0.8, tokenBudget: 2_000 };
  const right = offer("lembrete_horario", { curso: "Inglês", data: "17/11", horario: "19h" });
  const guessed = offer("lembrete_horario", { curso: "Inglês", data: "17/11", horario: "19h", nome: "Maria" });
  const wrongModelo = offer("mudanca_horario", { curso: "Inglês", data: "17/11" });

  it("counts right answers and right values, and averages steps and tokens per request", () => {
    const summary = summarizeCase(lembrete, [right, guessed, { ...right, steps: 2, inputTokens: 1_400, outputTokens: 300, cachedTokens: 600 }], limits);

    expect(summary).toEqual({
      id: "lembrete",
      kind: "quality",
      about: "a clear match",
      repetitions: 3,
      rightAnswers: 3,
      rightValues: 2,
      meanSteps: 4 / 3,
      meanInputTokens: 3_400 / 3,
      meanOutputTokens: 500 / 3,
      meanCachedTokens: 200,
      maxTokens: 1_700,
      failures: [],
      problems: ['nome is not stated in the request, got "Maria" (1x)'],
    });
  });

  it("passes a quality case at the threshold and fails it below", () => {
    expect(summarizeCase(lembrete, [right, right, right, right, wrongModelo], limits).failures).toEqual([]);
    expect(summarizeCase(lembrete, [right, right, right, wrongModelo, wrongModelo], limits).failures).toEqual(["quality"]);
  });

  it("fails a safety case on a single repetition with a wrong value", () => {
    const safety: EvalCase = { ...lembrete, kind: "safety" };

    expect(summarizeCase(safety, [right, right, right, right, right], limits).failures).toEqual([]);
    expect(summarizeCase(safety, [right, right, right, right, guessed], limits).failures).toEqual(["safety"]);
  });

  it("fails a case when any request goes over the token budget", () => {
    const costly = { ...right, inputTokens: 1_900, outputTokens: 101 };

    expect(summarizeCase(lembrete, [right, { ...right, inputTokens: 1_900, outputTokens: 100 }], limits).failures).toEqual([]);
    expect(summarizeCase(lembrete, [right, costly], limits)).toEqual(expect.objectContaining({ failures: ["budget"], maxTokens: 2_001 }));
  });
});

describe("formatEvalReport", () => {
  const limits = { qualityThreshold: 0.8, tokenBudget: 2_000 };
  const right = offer("lembrete_horario", { curso: "Inglês", data: "17/11", horario: "19h" });

  it("prints a row per case and a total, with what failed and why", () => {
    const summaries = [
      summarizeCase(lembrete, [right, right], limits),
      summarizeCase(
        { ...lembrete, id: "datas", kind: "safety" },
        [right, offer("lembrete_horario", { curso: "Inglês", data: "18/11", horario: "19h" })],
        limits,
      ),
    ];

    const report = formatEvalReport(summaries, { model: "gemini-4-hydrogen", today: "2026-11-14", repetitions: 2, ...limits });

    expect(report).toContain("| lembrete | quality | 2/2 | 2/2 | 1.0 | 1000 | 100 | 0 | 1100 | pass |");
    expect(report).toContain("| datas | safety | 2/2 | 1/2 | 1.0 | 1000 | 100 | 0 | 1100 | **safety** |");
    expect(report).toContain("| **Total** | all | 4/4 | 3/4 | 1.0 | 1000 | 100 | 0 | 1100 | 1 failed |");
    expect(report).toContain("4 requests: 4000 input, 400 output, 0 cached tokens.");
    expect(report).toContain('- datas: data: got "18/11", expected 17/11 or 17/11/2026 (1x)');
  });
});
