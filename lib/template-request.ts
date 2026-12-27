import {
  IMAGE_TOO_LARGE,
  TEMPLATE_IMAGE_MAX_BYTES,
  type TemplateDraft,
  type TemplateRuleViolation,
} from "@/lib/template-rules";
import { isTemplateTopic } from "@/lib/template-topics";

/** Room in a request for the text fields and the form framing around the image. */
const REQUEST_OVERHEAD_BYTES = 100_000;

/**
 * Whether the declared Content-Length is too big to be a Template with an image
 * within the limit. Checked before the body is read, so an oversized upload is
 * never buffered. A request that does not declare its length cannot be judged here.
 */
export function requestIsTooLarge(headers: Headers): boolean {
  const length = Number(headers.get("content-length"));
  return Number.isFinite(length) && length > TEMPLATE_IMAGE_MAX_BYTES + REQUEST_OVERHEAD_BYTES;
}

/** Reads a Template draft from the JSON body of POST /api/templates; null when malformed. */
export function draftFromJson(value: unknown): TemplateDraft | null {
  if (typeof value !== "object" || value === null) return null;
  const { name, body, variables, topic } = value as Record<string, unknown>;
  if (typeof name !== "string" || typeof body !== "string" || !Array.isArray(variables)) {
    return null;
  }
  if (topic !== undefined && !isTemplateTopic(topic)) return null;
  const parsed = variables.map((entry) => {
    const v = entry as Record<string, unknown> | null;
    return typeof v?.name === "string" && typeof v?.example === "string"
      ? { name: v.name, example: v.example }
      : null;
  });
  if (parsed.some((entry) => entry === null)) return null;
  return { name, body, variables: parsed as TemplateDraft["variables"], topic };
}

/**
 * Reads a Template draft from a multipart form: `name`, `body`, `variables`
 * (a JSON string of { name, example }), an optional `topic` and an optional
 * `image` file. Null when malformed. The image's type is judged by the Template
 * rules; its size is checked here, before the bytes are read, and an oversized
 * file comes back as a violation with no image.
 */
export async function draftFromForm(
  form: FormData,
): Promise<{ draft: TemplateDraft; violations: TemplateRuleViolation[] } | null> {
  const variables = form.get("variables");
  if (typeof variables !== "string") return null;
  let parsedVariables: unknown;
  try {
    parsedVariables = JSON.parse(variables);
  } catch {
    return null;
  }
  const topic = form.get("topic");
  const draft = draftFromJson({
    name: form.get("name"),
    body: form.get("body"),
    variables: parsedVariables,
    topic: typeof topic === "string" && topic ? topic : undefined,
  });
  if (!draft) return null;

  const image = form.get("image");
  if (image === null || (typeof image === "string" && image === "")) return { draft, violations: [] };
  if (typeof image === "string") return null;
  // An empty file input submits a nameless, empty file: no image chosen.
  if (image.size === 0 && !image.name) return { draft, violations: [] };
  if (image.size > TEMPLATE_IMAGE_MAX_BYTES) return { draft, violations: [IMAGE_TOO_LARGE] };
  return { draft: { ...draft, image: { bytes: new Uint8Array(await image.arrayBuffer()), contentType: image.type } }, violations: [] };
}

export type TemplateRequest =
  | { kind: "draft"; draft: TemplateDraft; violations: TemplateRuleViolation[]; removeImage: boolean }
  | { kind: "too_large" }
  | { kind: "malformed" }
  // Not readable as JSON or as a form at all.
  | { kind: "unreadable" };

/**
 * Reads a Template draft from a POST or PATCH body: JSON, or multipart/form-data
 * when it carries an image. `removeImage` ("true" in a form, true in JSON) asks
 * an edit to take the current image off.
 */
export async function readTemplateRequest(request: Request): Promise<TemplateRequest> {
  const multipart = request.headers.get("content-type")?.startsWith("multipart/form-data");
  // Refused before the upload is buffered.
  if (multipart && requestIsTooLarge(request.headers)) return { kind: "too_large" };

  try {
    if (multipart) {
      const form = await request.formData();
      const parsed = await draftFromForm(form);
      if (!parsed) return { kind: "malformed" };
      return { kind: "draft", ...parsed, removeImage: form.get("removeImage") === "true" };
    }
    const json: unknown = await request.json();
    const draft = draftFromJson(json);
    if (!draft) return { kind: "malformed" };
    const removeImage = (json as Record<string, unknown>).removeImage === true;
    return { kind: "draft", draft, violations: [], removeImage };
  } catch {
    return { kind: "unreadable" };
  }
}
