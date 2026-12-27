import { describe, expect, it } from "vitest";

import { SHARED_VALUE_MAX_LENGTH, sharedValueProblem, sharedValuesProblem } from "@/lib/shared-value";

describe("sharedValueProblem", () => {
  it("accepts a short one-line value such as a date, a time or a place", () => {
    expect(sharedValueProblem("15/12 às 19h, no Auditório do Bloco B")).toBeNull();
  });

  it("accepts a value exactly at the maximum length", () => {
    expect(sharedValueProblem("a".repeat(SHARED_VALUE_MAX_LENGTH))).toBeNull();
  });

  it("refuses a value longer than the maximum, saying the limit", () => {
    expect(sharedValueProblem("a".repeat(SHARED_VALUE_MAX_LENGTH + 1))).toBe(
      `Use no máximo ${SHARED_VALUE_MAX_LENGTH} caracteres`,
    );
  });

  it("measures the value without the spaces around it", () => {
    expect(sharedValueProblem(`  ${"a".repeat(SHARED_VALUE_MAX_LENGTH)}  `)).toBeNull();
  });

  it.each([
    ["a line break", "dia 15\nàs 19h"],
    ["a carriage return", "dia 15\r\nàs 19h"],
    ["a tab", "dia 15\tàs 19h"],
    ["a line break at the end", "15/12\n"],
  ])("refuses %s", (_, value) => {
    expect(sharedValueProblem(value)).toBe("Escreva em uma linha só, sem quebra de linha");
  });

  it("refuses a blank value, which would fill nothing", () => {
    expect(sharedValueProblem("   ")).toBe("Escreva um valor");
  });

  it("refuses more than four spaces in a row, which Meta rejects", () => {
    expect(sharedValueProblem("dia 15     às 19h")).toBe("Não use mais de quatro espaços seguidos");
    expect(sharedValueProblem("dia 15    às 19h")).toBeNull();
  });
});

describe("sharedValuesProblem", () => {
  it("names the first Campo whose value is refused", () => {
    expect(sharedValuesProblem({ data: "15/12", local: "Bloco\nB" })).toBe(
      "Campo local: Escreva em uma linha só, sem quebra de linha",
    );
  });

  it("is null when every value is fine", () => {
    expect(sharedValuesProblem({ data: "15/12", local: "Bloco B" })).toBeNull();
  });
});
