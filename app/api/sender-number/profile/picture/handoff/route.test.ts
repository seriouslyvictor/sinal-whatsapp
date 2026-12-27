import { describe, expect, it } from "vitest";

import { offerProfilePicture } from "@/lib/profile-picture-handoff";

import { GET } from "./route";

const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);

describe("GET /api/sender-number/profile/picture/handoff", () => {
  it("returns 404 with no-store and nosniff headers for an unknown token", async () => {
    const response = await GET(
      new Request("https://escola.test/api/sender-number/profile/picture/handoff?token=inert-probe-token"),
    );

    expect(response.status).toBe(404);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(response.headers.get("X-Content-Type-Options")).toBe("nosniff");
  });

  it("returns 200 JPEG with no-store and nosniff headers for a live token", async () => {
    const offer = offerProfilePicture(jpeg, "https://escola.test/");
    try {
      const response = await GET(new Request(offer.url));

      expect(response.status).toBe(200);
      expect(response.headers.get("Content-Type")).toBe("image/jpeg");
      expect(response.headers.get("Cache-Control")).toBe("no-store");
      expect(response.headers.get("X-Content-Type-Options")).toBe("nosniff");
      expect(new Uint8Array(await response.arrayBuffer())).toEqual(jpeg);
    } finally {
      offer.withdraw();
    }
  });
});
