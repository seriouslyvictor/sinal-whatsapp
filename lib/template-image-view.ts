/**
 * Pure view logic for a Modelo's image: the browser-side check, the picker's
 * accept list, the image URL and alt text, and the upload body. Client-safe.
 */
import { IS_DEMO } from "@/lib/demo/config";
import { demoImages } from "@/lib/demo/images";
import { IMAGE_TYPES, isImageType } from "@/lib/message-image";
import {
  IMAGE_TOO_LARGE,
  IMAGE_WRONG_TYPE,
  TEMPLATE_IMAGE_MAX_BYTES,
  type TemplateDraft,
  type TemplateRuleViolation,
} from "@/lib/template-rules";
import { templateTitle } from "@/lib/template-view";

/** For the file picker's `accept`. */
export const IMAGE_INPUT_ACCEPT = IMAGE_TYPES.join(",");

/** The same type and size rules the server applies, so a bad file is refused before upload. */
export function checkImageFile(file: { type: string; size: number }): TemplateRuleViolation | null {
  if (!isImageType(file.type)) return IMAGE_WRONG_TYPE;
  return file.size > TEMPLATE_IMAGE_MAX_BYTES ? IMAGE_TOO_LARGE : null;
}

export function templateImageUrl(templateId: string): string {
  return `/api/templates/${encodeURIComponent(templateId)}/image`;
}

export function templateImageAlt(templateName: string): string {
  return templateName ? `Imagem do modelo ${templateTitle(templateName)}` : "Imagem do modelo";
}

/** What an image on screen needs: where it comes from and its alt text. */
export type ImageSource = { src: string; alt: string };

/**
 * Where to show a Modelo's image and its alt text; null when it has none. The URL
 * carries the Modelo's last edit, since the browser keeps each image URL for good.
 */
export function templateImageSource(template: {
  id: string;
  name: string;
  hasImage: boolean;
  updatedAt: string;
}): ImageSource | null {
  const demoImage = IS_DEMO ? demoImages.get(template.id) : undefined;
  if (demoImage) return { src: demoImage, alt: templateImageAlt(template.name) };
  return template.hasImage
    ? { src: `${templateImageUrl(template.id)}?v=${Date.parse(template.updatedAt)}`, alt: templateImageAlt(template.name) }
    : null;
}

/**
 * The picker in the Modelo dialog is one state: nothing chosen, a valid image,
 * a refused pick, or (when editing) the Modelo's own image, kept as it is. A
 * refused pick replaces whatever was there, so an image is attached only in the
 * valid state.
 */
export type ImagePick =
  | { kind: "none" }
  | { kind: "chosen"; file: File }
  | { kind: "refused"; message: string }
  | { kind: "current"; source: ImageSource };

export const NO_IMAGE: ImagePick = { kind: "none" };

/** Where the edit dialog's picker starts: the Modelo's own image, if it has one. */
export function currentImagePick(template: Parameters<typeof templateImageSource>[0]): ImagePick {
  const source = templateImageSource(template);
  return source ? { kind: "current", source } : NO_IMAGE;
}

/** The Modelo's own image to preview; a chosen file is previewed from its object URL instead. */
export function imagePreview(pick: ImagePick): ImageSource | null {
  return pick.kind === "current" ? pick.source : null;
}

export function pickImage(file: File): ImagePick {
  const violation = checkImageFile(file);
  return violation ? { kind: "refused", message: violation.message } : { kind: "chosen", file };
}

/** Dismisses a refused pick or removes the chosen image. */
export function clearImagePick(): ImagePick {
  return NO_IMAGE;
}

/** The file to upload with the Modelo; null unless the pick is valid. */
export function imageFromPick(pick: ImagePick): File | null {
  return pick.kind === "chosen" ? pick.file : null;
}

export function imagePickError(pick: ImagePick): string | null {
  return pick.kind === "refused" ? pick.message : null;
}

/** While a refusal is showing, saving would silently drop the image the Operator tried to add. */
export function imageBlocksSave(pick: ImagePick): boolean {
  return pick.kind === "refused";
}

export function chooseImageLabel(pick: ImagePick): string {
  return pick.kind === "chosen" || pick.kind === "current" ? "Trocar imagem" : "Escolher imagem";
}

export function removeImageLabel(pick: ImagePick): string {
  return pick.kind === "refused" ? "Descartar arquivo" : "Remover imagem";
}

/** The multipart body POST /api/templates takes when a Modelo has an image. */
export function templateFormData(draft: TemplateDraft, image: File): FormData {
  const form = new FormData();
  form.set("name", draft.name);
  form.set("body", draft.body);
  form.set("variables", JSON.stringify(draft.variables));
  if (draft.topic) form.set("topic", draft.topic);
  form.set("image", image);
  return form;
}

/** The POST /api/templates request: JSON as ever, or multipart when the Modelo has an image. */
export function templateRequest(draft: TemplateDraft, image: File | null): RequestInit {
  if (image) return { method: "POST", body: templateFormData(draft, image) };
  return {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      name: draft.name,
      body: draft.body,
      variables: draft.variables,
      topic: draft.topic,
    }),
  };
}

/**
 * The PATCH /api/templates/[id] request for an edit: multipart with a newly chosen
 * image, JSON otherwise. The current image stays unless the Operator removed it.
 */
export function templateEditRequest(
  templateId: string,
  draft: TemplateDraft,
  pick: ImagePick,
): { url: string; init: RequestInit } {
  const url = `/api/templates/${encodeURIComponent(templateId)}`;
  const image = imageFromPick(pick);
  if (image) return { url, init: { method: "PATCH", body: templateFormData(draft, image) } };
  return {
    url,
    init: {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: draft.name,
        body: draft.body,
        variables: draft.variables,
        topic: draft.topic,
        removeImage: pick.kind === "none",
      }),
    },
  };
}
