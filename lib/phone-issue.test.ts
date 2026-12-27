import { describe, expect, it } from "vitest";

import { phoneIssue } from "@/lib/phone-issue";

describe("phoneIssue", () => {
  it.each(["31 98412-7306", "+55 (31) 98412-7306", "031 98412-7306"])("has nothing to say about %j", (phone) => {
    expect(phoneIssue(phone)).toBeNull();
  });

  it.each([
    ["", "sem telefone"],
    ["a combinar", "sem telefone"],
    ["31 984", "faltam dígitos"],
    ["98412-7306", "falta o DDD"],
    ["31 98412-730688", "dígitos demais"],
    ["23 98412-7306", "esse DDD não existe"],
    ["31 3412-7306", "é telefone fixo, use um celular"],
    ["31 8412-7306", "falta o 9 depois do DDD"],
    ["31 78412-7306", "falta o 9 depois do DDD"],
    ["31 99999-9999", "número improvável, confira"],
  ])("says what is wrong with %j", (phone, issue) => {
    expect(phoneIssue(phone)).toBe(issue);
  });
});
