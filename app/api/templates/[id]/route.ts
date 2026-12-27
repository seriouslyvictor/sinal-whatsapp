/**
 * One Modelo de mensagem
 *
 * PATCH  /api/templates/[id] - Edit a Template: the same body as POST /api/templates.
 *                              With no image the current one stays; removeImage
 *                              ("true" in a form, true in JSON) takes it off.
 *                              200 { template } | 422 { violations } | 400 malformed body
 *                              | 404 | 409 while an unfinished Envio uses it
 * DELETE /api/templates/[id] - Exclude a Template: deleted for good when no Envio
 *                              used it, archived (hidden, name freed) when one did.
 *                              200 { outcome: "deleted" | "archived" } | 404
 */

import { NextRequest, NextResponse } from "next/server";

import { draftOrRefusal } from "@/app/api/templates/request-response";
import { readTemplateRequest } from "@/lib/template-request";
import { getTemplates } from "@/lib/templates";

type RouteContext = { params: Promise<{ id: string }> };

const NOT_FOUND = "Modelo de mensagem não encontrado.";
const SENDING = "Um envio com este modelo ainda não terminou. Edite o modelo depois que ele terminar, ou cancele o envio.";

export async function PATCH(request: NextRequest, { params }: RouteContext) {
  const { id } = await params;
  const parsed = draftOrRefusal(await readTemplateRequest(request));
  if (!parsed.ok) return parsed.response;

  const result = await getTemplates().updateTemplate(id, parsed.draft);
  if (result.ok) return NextResponse.json({ template: result.template });
  if ("violations" in result) return NextResponse.json({ violations: result.violations }, { status: 422 });
  if (result.reason === "sending") return NextResponse.json({ error: SENDING }, { status: 409 });
  return NextResponse.json({ error: NOT_FOUND }, { status: 404 });
}

export async function DELETE(_request: NextRequest, { params }: RouteContext) {
  const { id } = await params;
  const result = await getTemplates().deleteTemplate(id);
  if (!result.ok) return NextResponse.json({ error: NOT_FOUND }, { status: 404 });
  return NextResponse.json({ outcome: result.outcome });
}
