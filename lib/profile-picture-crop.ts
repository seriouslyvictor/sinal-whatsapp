/** WhatsApp shows profile pictures as a centered square; 640px is its full size. */
export const PROFILE_PICTURE_SIZE = 640;

/** The largest centered square inside the image. */
export function squareCrop(width: number, height: number) {
  const size = Math.min(width, height);
  return { x: Math.floor((width - size) / 2), y: Math.floor((height - size) / 2), size };
}

export type CropArea = { x: number; y: number; width: number; height: number };

/** The square the operator chose, in whole pixels and inside the photo. */
export function fitSquare(area: CropArea, width: number, height: number) {
  const size = Math.max(1, Math.min(Math.round(Math.min(area.width, area.height)), width, height));
  const clamp = (value: number, max: number) => Math.min(Math.max(Math.round(value), 0), max - size);
  return { x: clamp(area.x, width), y: clamp(area.y, height), size };
}

/**
 * Browser only: crops the chosen photo to a square JPEG, the only format
 * WhatsApp accepts. `area` is the square chosen in the crop dialog, in the
 * photo's pixels; without it the largest centered square is used.
 */
export async function toProfileJpeg(file: Blob, area?: CropArea): Promise<Blob> {
  const bitmap = await createImageBitmap(file);
  try {
    const crop = area ? fitSquare(area, bitmap.width, bitmap.height) : squareCrop(bitmap.width, bitmap.height);
    const side = Math.min(crop.size, PROFILE_PICTURE_SIZE);
    const canvas = document.createElement("canvas");
    canvas.width = side;
    canvas.height = side;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("canvas unavailable");
    context.fillStyle = "#fff"; // Transparent PNG areas would turn black in JPEG.
    context.fillRect(0, 0, side, side);
    context.drawImage(bitmap, crop.x, crop.y, crop.size, crop.size, 0, 0, side, side);
    return await new Promise<Blob>((resolve, reject) => canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error("encode failed")), "image/jpeg", 0.9));
  } finally { bitmap.close(); }
}
