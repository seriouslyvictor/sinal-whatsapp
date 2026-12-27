import { NextResponse } from "next/server";

import type { TemplateRequest } from "@/lib/template-request";
import { IMAGE_TOO_LARGE, validateTemplateDraft } from "@/lib/template-rules";
import type { TemplateEdit } from "@/lib/templates";

/**
 * The draft to save from a Template request, or the response refusing it as it
 * came: oversized, malformed, or with an image already refused while reading.
 */
export function draftOrRefusal(parsed: TemplateRequest): { ok: true; draft: TemplateEdit } | { ok: false; response: NextResponse } {
  switch (parsed.kind) {
    case "too_large":
      return { ok: false, response: NextResponse.json({ violations: [IMAGE_TOO_LARGE] }, { status: 422 }) };
    case "unreadable":
      return { ok: false, response: NextResponse.json({ error: "Corpo da requisição inválido." }, { status: 400 }) };
    case "malformed":
      return {
        ok: false,
        response: NextResponse.json(
          { error: "Envie name, body, variables (lista de { name, example }) e, se quiser, um topic válido. Para enviar uma imagem, use multipart/form-data." },
          { status: 400 },
        ),
      };
    case "draft":
      if (parsed.violations.length > 0) {
        return {
          ok: false,
          response: NextResponse.json({ violations: [...validateTemplateDraft(parsed.draft), ...parsed.violations] }, { status: 422 }),
        };
      }
      return { ok: true, draft: { ...parsed.draft, removeImage: parsed.removeImage } };
  }
}
