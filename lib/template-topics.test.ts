import { describe, expect, it } from "vitest";

import { groupByTopic, isTemplateTopic, topicLabel } from "@/lib/template-topics";

describe("groupByTopic", () => {
  it("groups in display order and leaves out empty Topics", () => {
    const groups = groupByTopic([
      { id: "a", topic: "AVISOS_GERAIS" as const },
      { id: "b", topic: "CADASTRO" as const },
      { id: "c", topic: "CADASTRO" as const },
    ]);

    expect(groups.map((g) => [g.label, g.items.map((i) => i.id)])).toEqual([
      ["Cadastro", ["b", "c"]],
      ["Avisos gerais", ["a"]],
    ]);
  });
});

describe("isTemplateTopic", () => {
  it("accepts only known Topics", () => {
    expect(isTemplateTopic("EVENTOS")).toBe(true);
    expect(isTemplateTopic("eventos")).toBe(false);
    expect(isTemplateTopic(undefined)).toBe(false);
  });
});

describe("topicLabel", () => {
  it("returns the Operator-facing label", () => {
    expect(topicLabel("AGENDA")).toBe("Agenda e horários");
  });
});
