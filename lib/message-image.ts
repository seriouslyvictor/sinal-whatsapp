/**
 * The one definition of an image a message can carry: JPEG or PNG (Meta's image
 * header types). Provider-neutral and client-safe, so the Template rules, the
 * MessageSender seam and the adapters share it without depending on each other.
 */

const FORMATS = {
  "image/jpeg": { signature: [0xff, 0xd8, 0xff], extension: "jpg" },
  "image/png": { signature: [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], extension: "png" },
} as const;

export type ImageType = keyof typeof FORMATS;
export const IMAGE_TYPES = Object.keys(FORMATS) as ImageType[];

export type MessageImage = { readonly bytes: Uint8Array; readonly contentType: ImageType };

/** Whether `value` is an allowed type. Never true for inherited names like "constructor". */
export function isImageType(value: unknown): value is ImageType {
  return typeof value === "string" && IMAGE_TYPES.includes(value as ImageType);
}

/** Whether the bytes start the way an image of `type` does. */
export function hasImageSignature(bytes: Uint8Array, type: ImageType): boolean {
  return FORMATS[type].signature.every((byte, index) => bytes[index] === byte);
}

export function imageFileName(type: ImageType): string {
  return `image.${FORMATS[type].extension}`;
}
