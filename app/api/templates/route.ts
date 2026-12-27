/**
 * Modelos de mensagem
 *
 * GET  /api/templates - List active Templates ordered by name
 * POST /api/templates - Create a Template. Either JSON ({ name, body, variables, topic? })
 *                       or multipart/form-data with name, body, variables (a JSON string),
 *                       topic? and image? (a JPEG or PNG file, up to 5 MB).
 *                       201 { template } | 422 { violations } | 400 malformed body
 *                       A Template says whether it has an image (hasImage); the bytes are
 *                       at GET /api/templates/[id]/image, never in the list.
 */

import { NextRequest, NextResponse } from "next/server";

import { draftOrRefusal } from "@/app/api/templates/request-response";
import { getTemplates } from "@/lib/templates";
import { readTemplateRequest } from "@/lib/template-request";

export async function GET() {
  const templates = await getTemplates().listTemplates();
  return NextResponse.json({ templates });
}

export async function POST(request: NextRequest) {
  const parsed = draftOrRefusal(await readTemplateRequest(request));
  if (!parsed.ok) return parsed.response;

  const result = await getTemplates().createTemplate(parsed.draft);
  if (!result.ok) {
    return NextResponse.json({ violations: result.violations }, { status: 422 });
  }
  return NextResponse.json({ template: result.template }, { status: 201 });
}
