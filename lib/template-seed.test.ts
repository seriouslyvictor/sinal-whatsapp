import { describe, expect, it } from "vitest";

import { DEMO_TEMPLATES } from "@/lib/template-seed";
import { validateTemplateDraft } from "@/lib/template-rules";

describe("DEMO_TEMPLATES", () => {
  it.each(DEMO_TEMPLATES.map((t) => [t.name, t] as const))("%s follows the template rules", (_n, t) => {
    expect(validateTemplateDraft(t)).toEqual([]);
  });

  it("has unique names", () => {
    const names = DEMO_TEMPLATES.map((t) => t.name);
    expect(new Set(names).size).toBe(names.length);
  });
});
