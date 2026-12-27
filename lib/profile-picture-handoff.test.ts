import { describe, expect, it } from "vitest";

import { isJpeg, offerProfilePicture, takeProfilePicture } from "./profile-picture-handoff";

const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);

describe("profile picture hand-off", () => {
  it("serves the offered picture on the app's origin until it is withdrawn", () => {
    const offer = offerProfilePicture(jpeg, "https://escola.test/api/webhooks/evolution?secret=private");
    const url = new URL(offer.url);
    expect(url.origin + url.pathname).toBe("https://escola.test/api/sender-number/profile/picture/handoff");
    expect(url.search).not.toContain("private");
    expect(takeProfilePicture(url.searchParams.get("token"))).toEqual(jpeg);
    offer.withdraw();
    expect(takeProfilePicture(url.searchParams.get("token"))).toBeNull();
  });

  it("serves nothing for an expired, unknown or malformed token", () => {
    let now = 1_000;
    const offer = offerProfilePicture(jpeg, "https://escola.test/", () => now);
    const token = new URL(offer.url).searchParams.get("token");
    now += 60_000;
    expect(takeProfilePicture(token, () => now)).toBeNull();
    expect(takeProfilePicture("0".repeat(64))).toBeNull();
    expect(takeProfilePicture("../etc")).toBeNull();
    expect(takeProfilePicture(null)).toBeNull();
  });

  it("recognizes JPEG by its signature", () => {
    expect(isJpeg(jpeg)).toBe(true);
    expect(isJpeg(new Uint8Array([0x89, 0x50, 0x4e, 0x47]))).toBe(false);
  });
});
