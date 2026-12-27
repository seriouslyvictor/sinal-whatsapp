/**
 * GET /api/templates/[id]/image - The Template's image (JPEG or PNG bytes), for
 * the signed-in app. 404 when the Template has none.
 */

import { NextRequest, NextResponse } from "next/server";

import { getTemplates } from "@/lib/templates";

export async function GET(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const image = await getTemplates().getTemplateImage(id);
  if (!image) return NextResponse.json({ error: "Este modelo não tem imagem." }, { status: 404 });

  return new NextResponse(image.bytes as BodyInit, {
    headers: {
      "Content-Type": image.contentType,
      "Content-Length": String(image.bytes.length),
      // Callers version the URL with the Template's last edit (templateImageSource), so one URL
      // always names the same bytes and the browser may keep them for good.
      // Private: behind the login, never cached by a shared proxy.
      "Cache-Control": "private, max-age=31536000, immutable",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
