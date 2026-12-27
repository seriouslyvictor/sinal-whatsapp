import { describe, expect, it, vi } from "vitest";

import type { MessageImage } from "@/lib/message-image";
import { TemplateImageError } from "@/lib/template-image";
import { createTemplateImageCache } from "@/lib/template-image-cache";

function makeImage(sizeBytes: number, fillByte: number): MessageImage {
  return {
    bytes: new Uint8Array(sizeBytes).fill(fillByte),
    contentType: "image/png",
  };
}

describe("createTemplateImageCache", () => {
  it("caches loaded images by template id and updatedAt and serves subsequent hits without reloading", async () => {
    const cache = createTemplateImageCache();
    const version = { id: "tpl-1", updatedAt: new Date("2026-10-01T10:00:00.000Z") };
    const image = makeImage(128, 1);
    const load = vi.fn(async () => image);

    const first = await cache.getOrLoad(version, load);
    const second = await cache.getOrLoad(version, load);

    expect(first).toBe(image);
    expect(second).toBe(image);
    expect(load).toHaveBeenCalledTimes(1);
    expect(cache.size).toBe(1);
    expect(cache.totalBytes).toBe(128);
  });

  it("reloads when updatedAt changes for the same template id", async () => {
    const cache = createTemplateImageCache();
    const v1 = { id: "tpl-1", updatedAt: new Date("2026-10-01T10:00:00.000Z") };
    const v2 = { id: "tpl-1", updatedAt: new Date("2026-10-01T10:05:00.000Z") };
    const image1 = makeImage(64, 1);
    const image2 = makeImage(96, 2);

    const first = await cache.getOrLoad(v1, async () => image1);
    const second = await cache.getOrLoad(v2, async () => image2);

    expect(first).toBe(image1);
    expect(second).toBe(image2);
    expect(cache.size).toBe(2);
    expect(cache.totalBytes).toBe(160);
  });

  it("coalesces concurrent in-flight loads for the same version into a single load call", async () => {
    const cache = createTemplateImageCache();
    const version = { id: "tpl-1", updatedAt: new Date("2026-10-01T10:00:00.000Z") };
    const image = makeImage(256, 7);

    let resolveLoad!: (value: MessageImage) => void;
    const load = vi.fn(
      () =>
        new Promise<MessageImage>((resolve) => {
          resolveLoad = resolve;
        }),
    );

    const p1 = cache.getOrLoad(version, load);
    const p2 = cache.getOrLoad(version, load);
    const p3 = cache.getOrLoad(version, load);

    expect(load).toHaveBeenCalledTimes(1);
    resolveLoad(image);

    const results = await Promise.all([p1, p2, p3]);
    expect(results).toEqual([image, image, image]);
    expect(load).toHaveBeenCalledTimes(1);
    expect(cache.size).toBe(1);
  });

  it("does not cache failures and retries on subsequent calls", async () => {
    const cache = createTemplateImageCache();
    const version = { id: "tpl-bad", updatedAt: new Date("2026-10-01T10:00:00.000Z") };
    const recovered = makeImage(64, 9);

    const load = vi
      .fn<() => Promise<MessageImage>>()
      .mockRejectedValueOnce(new TemplateImageError())
      .mockResolvedValueOnce(recovered);

    await expect(cache.getOrLoad(version, load)).rejects.toBeInstanceOf(TemplateImageError);
    expect(cache.size).toBe(0);
    expect(cache.totalBytes).toBe(0);

    const second = await cache.getOrLoad(version, load);
    expect(second).toBe(recovered);
    expect(load).toHaveBeenCalledTimes(2);
    expect(cache.size).toBe(1);
  });

  it("evicts least-recently-used entries when maxBytes is exceeded", async () => {
    const cache = createTemplateImageCache({ maxBytes: 200 });
    const v1 = { id: "tpl-1", updatedAt: new Date("2026-10-01T10:00:00.000Z") };
    const v2 = { id: "tpl-2", updatedAt: new Date("2026-10-01T10:00:00.000Z") };
    const v3 = { id: "tpl-3", updatedAt: new Date("2026-10-01T10:00:00.000Z") };

    const load1 = vi.fn(async () => makeImage(100, 1));
    const load2 = vi.fn(async () => makeImage(100, 2));
    const load3 = vi.fn(async () => makeImage(100, 3));

    await cache.getOrLoad(v1, load1);
    await cache.getOrLoad(v2, load2);
    // Touch v1 so v2 becomes the least recently used entry.
    await cache.getOrLoad(v1, load1);
    // Adding v3 (100 bytes) exceeds 200 bytes -> evicts v2, keeping v1 and v3.
    await cache.getOrLoad(v3, load3);

    expect(cache.size).toBe(2);
    expect(cache.totalBytes).toBe(200);

    // v1 is still cached; v2 was evicted and must reload.
    await cache.getOrLoad(v1, load1);
    expect(load1).toHaveBeenCalledTimes(1);

    await cache.getOrLoad(v2, load2);
    expect(load2).toHaveBeenCalledTimes(2);
    expect(cache.totalBytes).toBeLessThanOrEqual(200);
  });

  it("evicts least-recently-used entries when maxEntries is exceeded", async () => {
    const cache = createTemplateImageCache({ maxBytes: 10_000, maxEntries: 2 });
    const v1 = { id: "tpl-1", updatedAt: new Date("2026-10-01T10:00:00.000Z") };
    const v2 = { id: "tpl-2", updatedAt: new Date("2026-10-01T10:00:00.000Z") };
    const v3 = { id: "tpl-3", updatedAt: new Date("2026-10-01T10:00:00.000Z") };

    const load1 = vi.fn(async () => makeImage(10, 1));
    const load2 = vi.fn(async () => makeImage(10, 2));
    const load3 = vi.fn(async () => makeImage(10, 3));

    await cache.getOrLoad(v1, load1);
    await cache.getOrLoad(v2, load2);
    await cache.getOrLoad(v3, load3);

    expect(cache.size).toBe(2);
    expect(cache.totalBytes).toBe(20);

    // v1 was evicted; v2 and v3 remain cached.
    await cache.getOrLoad(v2, load2);
    await cache.getOrLoad(v3, load3);
    expect(load2).toHaveBeenCalledTimes(1);
    expect(load3).toHaveBeenCalledTimes(1);

    await cache.getOrLoad(v1, load1);
    expect(load1).toHaveBeenCalledTimes(2);
  });

  it("returns an image larger than maxBytes without storing it or evicting existing entries", async () => {
    const cache = createTemplateImageCache({ maxBytes: 100 });
    const small = { id: "tpl-small", updatedAt: new Date("2026-10-01T10:00:00.000Z") };
    const oversized = { id: "tpl-big", updatedAt: new Date("2026-10-01T10:00:00.000Z") };

    const smallImage = makeImage(80, 1);
    const bigImage = makeImage(150, 2);

    await cache.getOrLoad(small, async () => smallImage);
    const loadedBig = await cache.getOrLoad(oversized, async () => bigImage);

    expect(loadedBig).toBe(bigImage);
    expect(cache.size).toBe(1);
    expect(cache.totalBytes).toBe(80);
  });
});
