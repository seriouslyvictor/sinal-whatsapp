import { describe, expect, it, vi } from "vitest";

import { IMAGE_TOO_LARGE, TEMPLATE_IMAGE_MAX_BYTES } from "@/lib/template-rules";
import { draftFromForm, draftFromJson, requestIsTooLarge } from "@/lib/template-request";

const variables = [{ name: "nome", example: "Maria" }];

function form(fields: Record<string, string | Blob>, fileName = "foto.png") {
  const data = new FormData();
  for (const [key, value] of Object.entries(fields)) {
    if (typeof value === "string") data.set(key, value);
    else data.set(key, value, fileName);
  }
  return data;
}

const base = { name: "lembrete", body: "Olá, {{nome}}!", variables: JSON.stringify(variables) };

describe("draftFromJson", () => {
  it("reads a draft without an image", () => {
    expect(draftFromJson({ name: "a", body: "b", variables })).toEqual({ name: "a", body: "b", variables, topic: undefined });
  });

  it.each([null, "x", { name: "a" }, { name: "a", body: "b", variables: [{ name: 1 }] }, { name: "a", body: "b", variables, topic: "NOPE" }])(
    "rejects %j",
    (value) => expect(draftFromJson(value)).toBeNull(),
  );
});

describe("draftFromForm", () => {
  it("reads a draft with an image file, keeping its declared type", async () => {
    const bytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);
    const { draft } = (await draftFromForm(form({ ...base, topic: "CADASTRO", image: new Blob([bytes], { type: "image/png" }) })))!;

    expect(draft).toMatchObject({ name: "lembrete", body: "Olá, {{nome}}!", variables, topic: "CADASTRO" });
    expect(draft?.image?.contentType).toBe("image/png");
    expect(Array.from(draft!.image!.bytes)).toEqual(Array.from(bytes));
  });

  it("reads a draft without an image, or with an empty file input", async () => {
    expect((await draftFromForm(form(base)))?.draft.image).toBeUndefined();
    const empty = new FormData();
    for (const [key, value] of Object.entries(base)) empty.set(key, value);
    empty.set("image", new File([], ""));
    expect((await draftFromForm(empty))?.draft.image).toBeUndefined();
  });

  it("refuses an oversized file part without reading its bytes", async () => {
    const big = new Blob([new Uint8Array(TEMPLATE_IMAGE_MAX_BYTES + 1)], { type: "image/png" });
    const read = vi.spyOn(Blob.prototype, "arrayBuffer");
    const parsed = await draftFromForm(form({ ...base, image: big }));

    expect(parsed?.violations).toEqual([IMAGE_TOO_LARGE]);
    expect(parsed?.draft.image).toBeUndefined();
    expect(read).not.toHaveBeenCalled();
    read.mockRestore();
  });

  it("rejects variables that are not JSON, and an image sent as text", async () => {
    expect(await draftFromForm(form({ ...base, variables: "{" }))).toBeNull();
    expect(await draftFromForm(form({ name: "a", body: "b" }))).toBeNull();
    expect(await draftFromForm(form({ ...base, image: "not a file" }))).toBeNull();
  });
});

describe("requestIsTooLarge", () => {
  const headers = (length?: string) => new Headers(length === undefined ? {} : { "content-length": length });

  it("refuses a body well over the image limit plus the text fields", () => {
    expect(requestIsTooLarge(headers(String(TEMPLATE_IMAGE_MAX_BYTES + 1_000_000)))).toBe(true);
  });

  it("lets a request with the largest image and its fields through", () => {
    expect(requestIsTooLarge(headers(String(TEMPLATE_IMAGE_MAX_BYTES + 50_000)))).toBe(false);
  });

  it("cannot judge a request that does not say its length", () => {
    expect(requestIsTooLarge(headers())).toBe(false);
    expect(requestIsTooLarge(headers("abc"))).toBe(false);
  });
});
