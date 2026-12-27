// @vitest-environment node
import { NextRequest } from "next/server";
import { describe, expect, it } from "vitest";

import { POST } from "@/app/api/templates/route";
import { TEMPLATE_IMAGE_MAX_BYTES } from "@/lib/template-rules";

describe("POST /api/templates", () => {
  it("refuses a multipart request over the size bound before reading it", async () => {
    const request = new NextRequest("http://localhost/api/templates", {
      method: "POST",
      headers: { "content-type": "multipart/form-data; boundary=x", "content-length": String(TEMPLATE_IMAGE_MAX_BYTES * 2) },
      // A body that would fail to parse as a form: reading it would give 400, not 422.
      body: "not a form",
    });

    const response = await POST(request);

    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({ violations: [{ field: "image", code: "image_too_large" }] });
  });
});
