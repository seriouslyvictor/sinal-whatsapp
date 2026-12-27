import type { MessageImage } from "@/lib/message-image";

/** Default memory cap for cached Template images in a worker process (50 MB). */
export const DEFAULT_TEMPLATE_IMAGE_CACHE_MAX_BYTES = 50 * 1024 * 1024;
/** Default entry cap for cached Template images in a worker process. */
export const DEFAULT_TEMPLATE_IMAGE_CACHE_MAX_ENTRIES = 50;

export type TemplateImageVersion = {
  readonly id: string;
  readonly updatedAt: Date;
};

export type TemplateImageCacheOptions = {
  /** Maximum total image bytes kept in memory. Defaults to 50 MB. */
  readonly maxBytes?: number;
  /** Maximum number of distinct template versions kept in memory. Defaults to 50. */
  readonly maxEntries?: number;
};

export type TemplateImageCache = {
  /**
   * Returns the cached image for this Template version, or loads and caches it.
   * Concurrent calls for the same version share a single in-flight load, and
   * failed loads are never cached.
   */
  getOrLoad(
    version: TemplateImageVersion,
    load: () => Promise<MessageImage>,
  ): Promise<MessageImage>;
  readonly size: number;
  readonly totalBytes: number;
};

function versionKey({ id, updatedAt }: TemplateImageVersion): string {
  return `${id}:${updatedAt.getTime()}`;
}

export function createTemplateImageCache(
  options: TemplateImageCacheOptions = {},
): TemplateImageCache {
  const maxBytes = Math.max(0, options.maxBytes ?? DEFAULT_TEMPLATE_IMAGE_CACHE_MAX_BYTES);
  const maxEntries = Math.max(0, options.maxEntries ?? DEFAULT_TEMPLATE_IMAGE_CACHE_MAX_ENTRIES);

  // Insertion order tracks recency: oldest entry is first, most recently used is last.
  const entries = new Map<string, MessageImage>();
  const inFlight = new Map<string, Promise<MessageImage>>();
  let totalBytes = 0;

  function touch(key: string, image: MessageImage): void {
    entries.delete(key);
    entries.set(key, image);
  }

  function store(key: string, image: MessageImage): void {
    const byteLength = image.bytes.byteLength;
    if (maxEntries < 1 || byteLength > maxBytes) {
      return;
    }

    const existing = entries.get(key);
    if (existing) {
      totalBytes -= existing.bytes.byteLength;
      entries.delete(key);
    }

    while (
      entries.size > 0 &&
      (totalBytes + byteLength > maxBytes || entries.size >= maxEntries)
    ) {
      const oldestKey = entries.keys().next().value;
      if (oldestKey === undefined) break;
      const oldest = entries.get(oldestKey);
      if (oldest) totalBytes -= oldest.bytes.byteLength;
      entries.delete(oldestKey);
    }

    entries.set(key, image);
    totalBytes += byteLength;
  }

  async function getOrLoad(
    version: TemplateImageVersion,
    load: () => Promise<MessageImage>,
  ): Promise<MessageImage> {
    const key = versionKey(version);
    const cached = entries.get(key);
    if (cached) {
      touch(key, cached);
      return cached;
    }

    const existingLoad = inFlight.get(key);
    if (existingLoad) {
      return existingLoad;
    }

    const pending = (async () => {
      const image = await load();
      store(key, image);
      return image;
    })();

    inFlight.set(key, pending);
    try {
      return await pending;
    } finally {
      if (inFlight.get(key) === pending) {
        inFlight.delete(key);
      }
    }
  }

  return {
    getOrLoad,
    get size() {
      return entries.size;
    },
    get totalBytes() {
      return totalBytes;
    },
  };
}
