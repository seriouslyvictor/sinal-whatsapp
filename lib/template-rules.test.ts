import { describe, expect, it } from "vitest";

import {
  extractCampos,
  TEMPLATE_IMAGE_MAX_BYTES,
  validateTemplateDraft,
  type TemplateDraft,
} from "@/lib/template-rules";

import { fakeJpeg, fakePng } from "@/lib/test-support/image-fixtures";

const valid: TemplateDraft = {
  name: "lembrete_horario",
  body: "Olá, {{nome}}! Sua aula de {{curso}} é amanhã.",
  variables: [
    { name: "nome", example: "Maria" },
    { name: "curso", example: "Inglês" },
  ],
};

const codes = (draft: TemplateDraft) => validateTemplateDraft(draft).map((v) => v.code);
const withBody = (body: string, variables = valid.variables): TemplateDraft => ({
  ...valid,
  body,
  variables,
});

describe("extractCampos", () => {
  it("returns unique names in order of first appearance", () => {
    expect(extractCampos("Oi {{b}}, {{a}} e {{b}} de novo. {{ c }}!")).toEqual(["b", "a", "c"]);
  });
  it("ignores empty Campos", () => {
    expect(extractCampos("Oi {{}} e {{ }}.")).toEqual([]);
  });
});

describe("validateTemplateDraft", () => {
  it("accepts a valid draft", () => {
    expect(validateTemplateDraft(valid)).toEqual([]);
  });

  describe("name", () => {
    it("is required", () => {
      expect(codes({ ...valid, name: "  " })).toContain("name_required");
    });
    it("rejects uppercase, spaces and accents, suggesting a fix", () => {
      const v = validateTemplateDraft({ ...valid, name: "Lembrete Horário" });
      expect(v[0].code).toBe("name_invalid");
      expect(v[0].message).toContain("lembrete_horario");
    });
    it("rejects names over 512 characters", () => {
      expect(codes({ ...valid, name: "a".repeat(513) })).toContain("name_too_long");
    });
  });

  describe("body", () => {
    it("is required", () => {
      expect(codes(withBody("  ", []))).toContain("body_required");
    });
    it("is limited to 1024 characters", () => {
      expect(codes(withBody("a".repeat(1025), []))).toContain("body_too_long");
      expect(codes(withBody("a".repeat(1024), []))).not.toContain("body_too_long");
    });
    it("rejects unbalanced braces", () => {
      expect(codes(withBody("Olá {nome} tudo bem?", []))).toContain("braces_malformed");
      expect(codes(withBody("Olá {{nome} tudo bem?", []))).toContain("braces_malformed");
    });
  });

  describe("Variable names", () => {
    const only = (name: string) => [{ name, example: "x" }];
    it("rejects uppercase and suggests the lowercase name", () => {
      const v = validateTemplateDraft(withBody("Olá, {{Nome}}!", only("Nome")));
      const violation = v.find((x) => x.code === "variable_name_invalid");
      expect(violation?.variable).toBe("Nome");
      expect(violation?.message).toContain("{{nome}}");
    });
    it("rejects hyphens and suggests an underscore", () => {
      const v = validateTemplateDraft(withBody("Aula em {{data-aula}} ok.", only("data-aula")));
      expect(v.find((x) => x.code === "variable_name_invalid")?.message).toContain("{{data_aula}}");
    });
    it("rejects accents and spaces", () => {
      expect(codes(withBody("Olá {{nº aluno}} ok.", only("nº aluno")))).toContain(
        "variable_name_invalid",
      );
    });
    it("rejects spaces around the name inside the braces, suggesting the tight form", () => {
      const v = validateTemplateDraft(withBody("Olá {{ nome }} ok.", only("nome")));
      expect(v.find((x) => x.code === "variable_name_invalid")?.message).toContain("{{nome}}");
    });
    it("accepts lowercase letters, digits and underscores", () => {
      expect(validateTemplateDraft(withBody("Olá {{aluno_1}} ok.", only("aluno_1")))).toEqual([]);
    });
  });

  describe("empty and free-standing Campos", () => {
    it("rejects empty Campos", () => {
      expect(codes(withBody("Olá {{}} tudo?", []))).toContain("campo_empty");
      expect(codes(withBody("Olá {{ }} tudo?", []))).toContain("campo_empty");
    });
    it("rejects a Campo at the start", () => {
      expect(codes(withBody("{{nome}}, sua aula é amanhã.", [valid.variables[0]]))).toContain(
        "campo_at_start",
      );
    });
    it("rejects a Campo at the end", () => {
      expect(codes(withBody("Sua aula é com {{nome}}", [valid.variables[0]]))).toContain(
        "campo_at_end",
      );
    });
    it("allows a Campo followed by punctuation", () => {
      expect(
        validateTemplateDraft(withBody("Sua aula é com {{nome}}.", [valid.variables[0]])),
      ).toEqual([]);
    });
    it("rejects adjacent Campos", () => {
      expect(codes(withBody("Olá {{nome}}  {{curso}}!"))).toContain("campos_adjacent");
    });
  });

  describe("Variable examples", () => {
    it("requires an entry for every Campo", () => {
      const v = validateTemplateDraft(withBody("Olá {{nome}} de {{curso}}!", [valid.variables[0]]));
      expect(v).toMatchObject([{ code: "example_missing", variable: "curso", field: "variables" }]);
    });
    it("requires a non-blank example", () => {
      const v = validateTemplateDraft(
        withBody("Olá {{nome}} de {{curso}}!", [
          { name: "nome", example: "Maria" },
          { name: "curso", example: "   " },
        ]),
      );
      expect(v).toMatchObject([{ code: "example_blank", variable: "curso" }]);
    });
    it("rejects an example for a Campo that is not in the text", () => {
      const v = validateTemplateDraft({
        ...valid,
        variables: [...valid.variables, { name: "extra", example: "x" }],
      });
      expect(v).toMatchObject([{ code: "variable_orphan", variable: "extra" }]);
    });
    it("rejects duplicate entries", () => {
      const v = validateTemplateDraft({
        ...valid,
        variables: [...valid.variables, { name: "nome", example: "Ana" }],
      });
      expect(v.map((x) => x.code)).toEqual(["variable_duplicate"]);
    });
  });
});

describe("template image", () => {
  const PNG = Array.from(fakePng().bytes.slice(0, 8));
  const JPEG = Array.from(fakeJpeg().bytes.slice(0, 4));
  const image = (contentType: string, head: number[], size = 1024) => {
    const bytes = new Uint8Array(size);
    bytes.set(head);
    return { bytes, contentType };
  };
  const violations = (img: ReturnType<typeof image>) =>
    validateTemplateDraft({ ...valid, image: img }).filter((v) => v.field === "image");

  it("accepts a JPEG and a PNG", () => {
    expect(violations(image("image/jpeg", JPEG))).toEqual([]);
    expect(violations(image("image/png", PNG))).toEqual([]);
  });

  it("accepts an image of exactly 5 MB and rejects one byte more", () => {
    expect(violations(image("image/png", PNG, TEMPLATE_IMAGE_MAX_BYTES))).toEqual([]);
    expect(violations(image("image/png", PNG, TEMPLATE_IMAGE_MAX_BYTES + 1))).toMatchObject([
      { field: "image", code: "image_too_large", message: "A imagem pode ter no máximo 5 MB." },
    ]);
  });

  it.each(["image/gif", "image/webp", "application/pdf"])("rejects %s", (contentType) => {
    expect(violations(image(contentType, PNG))).toMatchObject([
      { field: "image", code: "image_type", message: "Use uma imagem JPEG ou PNG." },
    ]);
  });

  it("rejects bytes that are not the image they claim to be", () => {
    expect(violations(image("image/png", JPEG))).toMatchObject([{ code: "image_type" }]);
    expect(violations(image("image/jpeg", PNG))).toMatchObject([{ code: "image_type" }]);
  });

  it("rejects an empty image", () => {
    expect(violations({ bytes: new Uint8Array(0), contentType: "image/png" })).toMatchObject([
      { code: "image_type" },
    ]);
  });

  it("needs no image", () => {
    expect(validateTemplateDraft(valid)).toEqual([]);
  });
});

describe("template image declared type", () => {
  it.each(["constructor", "__proto__", "toString", "hasOwnProperty", ""])("gives the type violation for %j, never an error", (contentType) => {
    const draft = { ...valid, image: { bytes: new Uint8Array([0x89, 0x50, 0x4e, 0x47]), contentType } };
    expect(validateTemplateDraft(draft).filter((v) => v.field === "image")).toMatchObject([{ code: "image_type" }]);
  });
});
