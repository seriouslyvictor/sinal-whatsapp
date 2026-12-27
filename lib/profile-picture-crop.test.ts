import { describe, expect, it } from "vitest";

import { fitSquare, squareCrop } from "./profile-picture-crop";

describe("squareCrop", () => {
  it("keeps the center of a landscape or portrait photo", () => {
    expect(squareCrop(1600, 900)).toEqual({ x: 350, y: 0, size: 900 });
    expect(squareCrop(900, 1601)).toEqual({ x: 0, y: 350, size: 900 });
    expect(squareCrop(500, 500)).toEqual({ x: 0, y: 0, size: 500 });
  });
});

describe("fitSquare", () => {
  it("keeps the chosen square, rounded to whole pixels", () => {
    expect(fitSquare({ x: 120.4, y: 80.6, width: 400.2, height: 399.8 }, 1600, 900)).toEqual({ x: 120, y: 81, size: 400 });
  });

  it("pulls a square that spills past the photo back inside it", () => {
    expect(fitSquare({ x: 1400, y: -20, width: 300, height: 300 }, 1600, 900)).toEqual({ x: 1300, y: 0, size: 300 });
    expect(fitSquare({ x: 0, y: 0, width: 1200, height: 1200 }, 1600, 900)).toEqual({ x: 0, y: 0, size: 900 });
  });
});
