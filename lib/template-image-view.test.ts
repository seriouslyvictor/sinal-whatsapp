import { describe, expect, it } from "vitest";

import {
  chooseImageLabel,
  clearImagePick,
  checkImageFile,
  currentImagePick,
  imagePreview,
  imageBlocksSave,
  imageFromPick,
  IMAGE_INPUT_ACCEPT,
  imagePickError,
  NO_IMAGE,
  pickImage,
  removeImageLabel,
  templateFormData,
  templateRequest,
  templateEditRequest,
  templateImageAlt,
  templateImageSource,
  templateImageUrl,
} from "@/lib/template-image-view";
import { TEMPLATE_IMAGE_MAX_BYTES } from "@/lib/template-rules";

describe("checkImageFile", () => {
  it("accepts JPEG and PNG within the limit", () => {
    expect(checkImageFile({ type: "image/jpeg", size: 1000 })).toBeNull();
    expect(checkImageFile({ type: "image/png", size: TEMPLATE_IMAGE_MAX_BYTES })).toBeNull();
  });
  it("refuses other types in pt-BR", () => {
    expect(checkImageFile({ type: "image/gif", size: 10 })).toMatchObject({
      field: "image",
      code: "image_type",
      message: "Use uma imagem JPEG ou PNG.",
    });
    expect(checkImageFile({ type: "", size: 10 })?.code).toBe("image_type");
  });
  it("refuses a file over the limit in pt-BR", () => {
    expect(checkImageFile({ type: "image/png", size: TEMPLATE_IMAGE_MAX_BYTES + 1 })).toMatchObject({
      code: "image_too_large",
      message: "A imagem pode ter no máximo 5 MB.",
    });
  });
  it("judges the type before the size", () => {
    expect(checkImageFile({ type: "image/gif", size: TEMPLATE_IMAGE_MAX_BYTES + 1 })?.code).toBe(
      "image_type"
    );
  });
});

describe("IMAGE_INPUT_ACCEPT", () => {
  it("lists the allowed types for the file picker", () => {
    expect(IMAGE_INPUT_ACCEPT).toBe("image/jpeg,image/png");
  });
});

describe("templateImageUrl", () => {
  it("points at the app's own image route", () => {
    expect(templateImageUrl("abc")).toBe("/api/templates/abc/image");
  });
  it("encodes the id", () => {
    expect(templateImageUrl("a/b")).toBe("/api/templates/a%2Fb/image");
  });
});

describe("templateImageAlt", () => {
  it("names the Modelo", () => {
    expect(templateImageAlt("lembrete_horario")).toBe("Imagem do modelo Lembrete horário");
  });
  it("falls back when the Modelo has no name yet", () => {
    expect(templateImageAlt("")).toBe("Imagem do modelo");
  });
});

describe("templateImageSource", () => {
  const updatedAt = "2026-10-15T12:00:00.000Z";

  it("gives the URL and alt text of a Modelo with an image", () => {
    expect(templateImageSource({ id: "t1", name: "lembrete_horario", hasImage: true, updatedAt })).toEqual({
      src: "/api/templates/t1/image?v=1792065600000",
      alt: "Imagem do modelo Lembrete horário",
    });
  });
  it("gives an edited Modelo's image a new URL, so a cached old image is not shown", () => {
    const before = templateImageSource({ id: "t1", name: "a", hasImage: true, updatedAt });
    const after = templateImageSource({ id: "t1", name: "a", hasImage: true, updatedAt: "2026-10-15T12:05:00.000Z" });
    expect(after?.src).not.toBe(before?.src);
  });
  it("gives nothing for a Modelo without one", () => {
    expect(templateImageSource({ id: "t1", name: "a", hasImage: false, updatedAt })).toBeNull();
  });
});

describe("templateFormData", () => {
  const draft = {
    name: "aviso",
    body: "Olá {{nome}}!",
    variables: [{ name: "nome", example: "Ana" }],
    topic: "AGENDA" as const,
  };
  it("carries the text fields and the image file", () => {
    const file = new File([new Uint8Array([1])], "foto.png", { type: "image/png" });
    const form = templateFormData(draft, file);
    expect(form.get("name")).toBe("aviso");
    expect(form.get("body")).toBe("Olá {{nome}}!");
    expect(form.get("topic")).toBe("AGENDA");
    expect(JSON.parse(form.get("variables") as string)).toEqual(draft.variables);
    expect((form.get("image") as File).name).toBe("foto.png");
  });
});

describe("the image picker state", () => {
  const png = new File([new Uint8Array([1])], "foto.png", { type: "image/png" });
  const gif = new File([new Uint8Array([1])], "bicho.gif", { type: "image/gif" });

  it("starts with no image and does not block saving", () => {
    expect(imageFromPick(NO_IMAGE)).toBeNull();
    expect(imagePickError(NO_IMAGE)).toBeNull();
    expect(imageBlocksSave(NO_IMAGE)).toBe(false);
  });
  it("attaches a valid pick and does not block saving", () => {
    const pick = pickImage(png);
    expect(imageFromPick(pick)).toBe(png);
    expect(imagePickError(pick)).toBeNull();
    expect(imageBlocksSave(pick)).toBe(false);
  });
  it("keeps a refused pick as an error with nothing attached, blocking saving", () => {
    const pick = pickImage(gif);
    expect(imageFromPick(pick)).toBeNull();
    expect(imagePickError(pick)).toBe("Use uma imagem JPEG ou PNG.");
    expect(imageBlocksSave(pick)).toBe(true);
  });
  it("lets a refused pick replace a valid image, which is no longer attached", () => {
    expect(imageFromPick(pickImage(gif))).toBeNull();
  });
  it("lets a valid pick clear a refused one", () => {
    expect(imageBlocksSave(pickImage(png))).toBe(false);
  });
  it("is cleared by dismissing, from any state", () => {
    expect(clearImagePick()).toBe(NO_IMAGE);
  });
  it("words the buttons for the state", () => {
    expect(chooseImageLabel(NO_IMAGE)).toBe("Escolher imagem");
    expect(chooseImageLabel(pickImage(gif))).toBe("Escolher imagem");
    expect(chooseImageLabel(pickImage(png))).toBe("Trocar imagem");
    expect(removeImageLabel(pickImage(png))).toBe("Remover imagem");
    expect(removeImageLabel(pickImage(gif))).toBe("Descartar arquivo");
  });

  describe("when editing a Modelo", () => {
    const updatedAt = "2026-10-15T12:00:00.000Z";

    it("starts from the Modelo's own image, shown but not uploaded again", () => {
      const pick = currentImagePick({ id: "t1", name: "aviso", hasImage: true, updatedAt });
      expect(imagePreview(pick)).toEqual({ src: "/api/templates/t1/image?v=1792065600000", alt: "Imagem do modelo Aviso" });
      expect(imageFromPick(pick)).toBeNull();
      expect(imageBlocksSave(pick)).toBe(false);
      expect(chooseImageLabel(pick)).toBe("Trocar imagem");
      expect(removeImageLabel(pick)).toBe("Remover imagem");
    });
    it("starts with no image for a Modelo without one", () => {
      expect(currentImagePick({ id: "t1", name: "aviso", hasImage: false, updatedAt })).toBe(NO_IMAGE);
    });
  });
});

describe("templateRequest", () => {
  const draft = {
    name: "aviso",
    body: "Olá {{nome}}!",
    variables: [{ name: "nome", example: "Ana" }],
    topic: "AVISOS_GERAIS" as const,
  };
  it("is plain JSON without an image, exactly as before", () => {
    expect(templateRequest(draft, null)).toEqual({
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "aviso",
        body: "Olá {{nome}}!",
        variables: [{ name: "nome", example: "Ana" }],
        topic: "AVISOS_GERAIS",
      }),
    });
  });
  it("is multipart with an image, with no Content-Type so the browser adds the boundary", () => {
    const file = new File([new Uint8Array([1])], "foto.png", { type: "image/png" });
    const init = templateRequest(draft, file);
    expect(init.method).toBe("POST");
    expect(init.headers).toBeUndefined();
    expect(init.body).toBeInstanceOf(FormData);
    expect((init.body as FormData).get("name")).toBe("aviso");
    expect((init.body as FormData).get("image")).toBe(file);
  });
});

describe("templateEditRequest", () => {
  const draft = {
    name: "aviso",
    body: "Olá {{nome}}!",
    variables: [{ name: "nome", example: "Ana" }],
    topic: "AVISOS_GERAIS" as const,
  };
  const current = currentImagePick({ id: "t1", name: "aviso", hasImage: true, updatedAt: "2026-10-15T12:00:00.000Z" });

  it("patches the Modelo's own route", () => {
    expect(templateEditRequest("t/1", draft, current).url).toBe("/api/templates/t%2F1");
    expect(templateEditRequest("t1", draft, current).init.method).toBe("PATCH");
  });
  it("keeps the current image by sending none", () => {
    const { init } = templateEditRequest("t1", draft, current);
    expect(JSON.parse(init.body as string)).toEqual({ ...draft, removeImage: false });
  });
  it("takes the image off when the Operator removed it", () => {
    const { init } = templateEditRequest("t1", draft, NO_IMAGE);
    expect(JSON.parse(init.body as string)).toMatchObject({ removeImage: true });
  });
  it("uploads a newly chosen image as multipart", () => {
    const file = new File([new Uint8Array([1])], "nova.png", { type: "image/png" });
    const { init } = templateEditRequest("t1", draft, pickImage(file));
    expect(init.method).toBe("PATCH");
    expect((init.body as FormData).get("image")).toBe(file);
  });
});
