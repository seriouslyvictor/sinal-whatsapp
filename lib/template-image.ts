import { isImageType, type MessageImage } from "@/lib/message-image";

/** The columns that hold a Template's image. */
export type TemplateImageColumns = { imageData: Uint8Array | null; imageType: string | null };

/** A Template has an image exactly when its type is stored; the bytes come with it. */
export function templateHasImage(columns: Pick<TemplateImageColumns, "imageType">): boolean {
  return columns.imageType !== null;
}

export class TemplateImageError extends Error {
  constructor() {
    super("A imagem do modelo está ausente ou em formato não aceito. A mensagem não foi enviada.");
    this.name = "TemplateImageError";
  }
}

/**
 * The Template's image, or null when it has none. A Template that has one but
 * whose stored bytes or type are unusable throws: it must never go out without
 * its image.
 */
export function templateImage(columns: TemplateImageColumns): MessageImage | null {
  if (!templateHasImage(columns)) return null;
  if (!columns.imageData || !isImageType(columns.imageType)) throw new TemplateImageError();
  return { bytes: columns.imageData, contentType: columns.imageType };
}
