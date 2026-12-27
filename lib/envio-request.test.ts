import { describe, expect, it } from "vitest";

import { parseCreateEnvioBody, parsePrepareBody } from "@/lib/envio-request";

const body = { templateId: "t1", rows: [{ Telefone: "11987654321" }], phoneColumn: "Telefone", columnMapping: {} };

describe("parsePrepareBody", () => {
  it("passes Shared Values through to send preparation", () => {
    expect(parsePrepareBody({ ...body, sharedValues: { data: "15/12" } })).toEqual({
      ok: true,
      input: { ...body, sharedValues: { data: "15/12" } },
    });
  });

  it("accepts a body without Shared Values, as before", () => {
    expect(parsePrepareBody(body)).toEqual({ ok: true, input: body });
  });

  it("refuses Shared Values that are not text", () => {
    expect(parsePrepareBody({ ...body, sharedValues: { data: 15 } })).toEqual({
      ok: false,
      error: "Os valores de Mesmo valor para todos estão em um formato inválido",
    });
  });
});

describe("parseCreateEnvioBody", () => {
  const create = { ...body, name: "Reunião de pais" };

  it("records that the Envio was prepared by the Assistente", () => {
    expect(parseCreateEnvioBody({ ...create, preparedByAssistant: true })).toEqual({
      ok: true,
      input: { ...create, preparedByAssistant: true },
    });
  });

  it("treats an Envio without the flag as started by hand", () => {
    expect(parseCreateEnvioBody(create)).toEqual({ ok: true, input: { ...create, preparedByAssistant: false } });
  });

  it("refuses a flag that is not true or false", () => {
    expect(parseCreateEnvioBody({ ...create, preparedByAssistant: "sim" })).toEqual({
      ok: false,
      error: "Corpo da requisição inválido",
    });
  });
});
