import type { MessageImage } from "@/lib/message-image";

/** Bytes that start like a PNG / a JPEG; the content is not a decodable picture. */
export function fakePng(size = 12): MessageImage {
  const bytes = new Uint8Array(size).map((_, index) => index % 251);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  return { bytes, contentType: "image/png" };
}

export function fakeJpeg(size = 8): MessageImage {
  const bytes = new Uint8Array(size).map((_, index) => index % 251);
  bytes.set([0xff, 0xd8, 0xff, 0xe0]);
  return { bytes, contentType: "image/jpeg" };
}
