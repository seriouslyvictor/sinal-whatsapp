/**
 * Meta's template rules for a Modelo de mensagem. Pure and client-safe: the
 * server validates with it before saving and the form uses it for live hints.
 * Messages are written for office staff, so they say "Campo", not "placeholder".
 */

import { hasImageSignature, isImageType } from "@/lib/message-image";
import type { TemplateTopic } from "@/lib/template-topics";

export type TemplateVariable = { name: string; example: string };
/** An uploaded file whose declared type is not yet trusted; the rules narrow it to a MessageImage. */
export type UploadedImage = { bytes: Uint8Array; contentType: string };
export type TemplateDraft = {
  name: string;
  body: string;
  variables: TemplateVariable[];
  /** Assunto; defaults to Avisos gerais. */
  topic?: TemplateTopic;
  image?: UploadedImage;
};
export type TemplateRuleViolation = {
  field: "name" | "body" | "variables" | "image";
  variable?: string;
  code: string;
  message: string;
};

export const TEMPLATE_NAME_MAX_LENGTH = 512;
export const TEMPLATE_BODY_MAX_LENGTH = 1024;
/** Meta's limit for an image header. */
export const TEMPLATE_IMAGE_MAX_BYTES = 5 * 1024 * 1024;

export const IMAGE_TOO_LARGE: TemplateRuleViolation = {
  field: "image",
  code: "image_too_large",
  message: "A imagem pode ter no máximo 5 MB.",
};

export const IMAGE_WRONG_TYPE: TemplateRuleViolation = {
  field: "image",
  code: "image_type",
  message: "Use uma imagem JPEG ou PNG.",
};

function validateImage({ bytes, contentType }: UploadedImage): TemplateRuleViolation[] {
  // The bytes are checked too: a renamed file would be refused only when sending.
  if (!isImageType(contentType) || !hasImageSignature(bytes, contentType)) {
    return [IMAGE_WRONG_TYPE];
  }
  return bytes.length > TEMPLATE_IMAGE_MAX_BYTES ? [IMAGE_TOO_LARGE] : [];
}

/** Another active Modelo has this name. Checked when saving, and on the Assistente's card. */
export const NAME_TAKEN: TemplateRuleViolation = {
  field: "name",
  code: "name_taken",
  message: "Já existe um modelo com esse nome. Escolha outro nome.",
};

const VALID_IDENTIFIER = /^[a-z0-9_]+$/;
/** A `{{...}}` Campo token; group 1 is the raw text between the braces. */
export const CAMPO_TOKEN = /\{\{([^{}]*)\}\}/g;

/** Unique Campo names in the body, in order of first appearance. */
export function extractCampos(body: string): string[] {
  const names: string[] = [];
  for (const match of body.matchAll(CAMPO_TOKEN)) {
    const name = match[1].trim();
    if (name && !names.includes(name)) names.push(name);
  }
  return names;
}

/** Suggests the closest valid name, e.g. "Data-Aula" -> "data_aula". */
function suggestName(name: string): string {
  return name
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
}

export function validateTemplateDraft(draft: TemplateDraft): TemplateRuleViolation[] {
  const violations: TemplateRuleViolation[] = [];
  const add = (v: TemplateRuleViolation) => violations.push(v);

  // Name
  if (!draft.name.trim()) {
    add({ field: "name", code: "name_required", message: "Dê um nome ao modelo." });
  } else {
    if (!VALID_IDENTIFIER.test(draft.name)) {
      const suggestion = suggestName(draft.name);
      add({
        field: "name",
        code: "name_invalid",
        message:
          "O nome do modelo só pode ter letras minúsculas, números e sublinhado (_), sem espaços nem acentos." +
          (suggestion ? ` Que tal "${suggestion}"?` : ""),
      });
    }
    if (draft.name.length > TEMPLATE_NAME_MAX_LENGTH) {
      add({
        field: "name",
        code: "name_too_long",
        message: `O nome do modelo pode ter no máximo ${TEMPLATE_NAME_MAX_LENGTH} caracteres.`,
      });
    }
  }

  // Body
  const body = draft.body;
  const trimmed = body.trim();
  if (!trimmed) {
    add({ field: "body", code: "body_required", message: "Escreva o texto do modelo." });
  }
  if (body.length > TEMPLATE_BODY_MAX_LENGTH) {
    add({
      field: "body",
      code: "body_too_long",
      message: `O texto pode ter no máximo ${TEMPLATE_BODY_MAX_LENGTH} caracteres (agora tem ${body.length}).`,
    });
  }

  // Campos in the body
  let hasEmptyCampo = false;
  const checked = new Set<string>();
  for (const match of body.matchAll(CAMPO_TOKEN)) {
    // Meta rejects padding inside the braces, so `{{ nome }}` is checked untrimmed.
    const raw = match[1];
    if (!raw.trim()) {
      hasEmptyCampo = true;
      continue;
    }
    if (!VALID_IDENTIFIER.test(raw) && !checked.has(raw)) {
      checked.add(raw);
      const suggestion = suggestName(raw);
      add({
        field: "body",
        variable: raw,
        code: "variable_name_invalid",
        message:
          `O Campo "${raw}" não é válido: use só letras minúsculas, números e sublinhado (_), sem espaços, hífen nem acentos.` +
          (suggestion ? ` Tente {{${suggestion}}}.` : ""),
      });
    }
  }
  if (hasEmptyCampo) {
    add({
      field: "body",
      code: "campo_empty",
      message:
        "Há um Campo vazio ({{ }}). Escreva o nome do Campo entre as chaves, por exemplo {{nome}}.",
    });
  }

  // Malformed braces: anything left after removing well-formed Campos.
  if (/[{}]/.test(body.replace(CAMPO_TOKEN, ""))) {
    add({
      field: "body",
      code: "braces_malformed",
      message:
        "Há chaves { } sem par no texto. Cada Campo deve estar assim: {{nome}}, com duas chaves de cada lado.",
    });
  }

  // Free-standing Campos
  if (trimmed.startsWith("{{")) {
    add({
      field: "body",
      code: "campo_at_start",
      message:
        'O texto não pode começar com um Campo. Comece com uma palavra, por exemplo: "Olá, {{nome}}".',
    });
  }
  if (trimmed.endsWith("}}")) {
    add({
      field: "body",
      code: "campo_at_end",
      message:
        "O texto não pode terminar com um Campo. Termine com uma palavra ou um ponto depois do Campo.",
    });
  }
  if (/\}\}\s+\{\{/.test(body)) {
    add({
      field: "body",
      code: "campos_adjacent",
      message: "Dois Campos não podem ficar colados um no outro. Coloque um texto entre eles.",
    });
  }

  // Variables (each Campo's example)
  const campos = extractCampos(body);
  const seen = new Set<string>();
  const duplicated = new Set<string>();
  for (const variable of draft.variables) {
    if (seen.has(variable.name)) duplicated.add(variable.name);
    seen.add(variable.name);
  }
  for (const name of duplicated) {
    add({
      field: "variables",
      variable: name,
      code: "variable_duplicate",
      message: `O Campo "${name}" aparece mais de uma vez na lista de exemplos.`,
    });
  }
  for (const name of campos) {
    const entry = draft.variables.find((v) => v.name === name);
    if (!entry) {
      add({
        field: "variables",
        variable: name,
        code: "example_missing",
        message: `Falta um exemplo para o Campo "${name}".`,
      });
    } else if (!entry.example.trim()) {
      add({
        field: "variables",
        variable: name,
        code: "example_blank",
        message: `Informe um exemplo para o Campo "${name}" (um valor real que apareceria na mensagem).`,
      });
    }
  }
  for (const name of seen) {
    if (!campos.includes(name)) {
      add({
        field: "variables",
        variable: name,
        code: "variable_orphan",
        message: `O Campo "${name}" tem um exemplo, mas não aparece no texto. Use {{${name}}} no texto ou remova o exemplo.`,
      });
    }
  }

  if (draft.image) violations.push(...validateImage(draft.image));

  return violations;
}
