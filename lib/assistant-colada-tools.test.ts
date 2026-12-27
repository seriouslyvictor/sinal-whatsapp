import { describe, expect, it } from "vitest";

import { checkReadRecipients } from "@/lib/assistant-colada-tools";

const LINHAS = [
  "João Silva 11 98765-4321, Maria (mãe do Pedro) 11 91234-5678",
  "Davi Reis",
  "11 97654-3210",
  "ligar depois",
];
const LISTA = { linhas: LINHAS, campos: ["turma"] };

const joao = { linhas: [1], nome: "João Silva", telefone: "11 98765-4321", campos: [] };
const maria = { linhas: [1], nome: "Maria", telefone: "11 91234-5678", campos: [{ campo: "turma", valor: "3A" }] };
const davi = { linhas: [2, 3], nome: "Davi Reis", telefone: "11 97654-3210", campos: [] };

describe("the model's read_recipients answer", () => {
  it("accepts rows whose phones are in the lines they came from, and says which lines are left", () => {
    const result = checkReadRecipients({ destinatarios: [joao, maria, davi], naoLidas: [] }, LISTA, new Set());

    expect(result).toEqual({
      ok: true,
      leitura: {
        destinatarios: [
          { linhas: [1], nome: "João Silva", telefone: "11987654321", campos: {} },
          { linhas: [1], nome: "Maria", telefone: "11912345678", campos: { turma: "3A" } },
          { linhas: [2, 3], nome: "Davi Reis", telefone: "11976543210", campos: {} },
        ],
        naoLidas: [],
        telefonesFora: 0,
      },
      faltam: [4],
    });
  });

  it("rejects a phone whose digits are not in the pasted text, and shows its line as unread", () => {
    // One digit swapped: still a valid number, but not the one pasted.
    const swapped = { ...joao, telefone: "11 98765-4312" };
    const result = checkReadRecipients({ destinatarios: [swapped, davi], naoLidas: [4] }, LISTA, new Set());

    expect(result).toMatchObject({
      ok: true,
      leitura: {
        destinatarios: [{ nome: "Davi Reis" }],
        naoLidas: [1, 4],
        telefonesFora: 1,
      },
    });
  });

  it("rejects a phone found only in another line than the ones the row cites", () => {
    const moved = { linhas: [2], nome: "Davi Reis", telefone: "11 97654-3210", campos: [] };
    const result = checkReadRecipients({ destinatarios: [moved], naoLidas: [] }, LISTA, new Set());

    expect(result).toMatchObject({ ok: true, leitura: { destinatarios: [], telefonesFora: 1 } });
  });

  it("accepts a phone the model wrote with the country code the text left out", () => {
    const result = checkReadRecipients(
      { destinatarios: [{ ...joao, telefone: "+55 11 98765-4321" }], naoLidas: [] },
      LISTA,
      new Set(),
    );

    expect(result).toMatchObject({ ok: true, leitura: { destinatarios: [{ telefone: "11987654321" }] } });
  });

  it("rejects a phone with a digit dropped, though its digits sit inside the pasted number", () => {
    const dropped = { ...joao, telefone: "1198765432" };
    const result = checkReadRecipients({ destinatarios: [dropped], naoLidas: [] }, LISTA, new Set());

    expect(result).toMatchObject({ ok: true, leitura: { destinatarios: [], naoLidas: [1], telefonesFora: 1 } });
  });

  it("rejects a phone made of the end of one number and the start of the next", () => {
    const lista = { linhas: ["Ana 11 98765-4321 / Bia 11 91234-5678"], campos: [] };
    // "654321" from the first number and "1191" from the second.
    const spanning = { linhas: [1], nome: "Ana", telefone: "6543211191", campos: [] };
    const joined = { linhas: [1], nome: "Bia", telefone: "1198765432111912", campos: [] };
    const result = checkReadRecipients({ destinatarios: [spanning, joined], naoLidas: [] }, lista, new Set());

    expect(result).toMatchObject({ ok: true, leitura: { destinatarios: [], telefonesFora: 2 } });
  });

  it("accepts a phone followed by a note that starts with a digit", () => {
    const lista = { linhas: ["João Silva 11 98712-4410 (3A)"], campos: [] };
    const joaoSilva = { linhas: [1], nome: "João Silva", telefone: "11 98712-4410", campos: [] };

    expect(checkReadRecipients({ destinatarios: [joaoSilva], naoLidas: [] }, lista, new Set())).toMatchObject({
      ok: true,
      leitura: { destinatarios: [{ telefone: "11987124410" }], telefonesFora: 0 },
    });
  });

  it("accepts a phone the text wrote with the country code or a leading 0 the model left out", () => {
    const lista = { linhas: ["Ana +55 (11) 98765-4321", "Bia 011 91234-5678"], campos: [] };
    const ana = { linhas: [1], nome: "Ana", telefone: "11987654321", campos: [] };
    const bia = { linhas: [2], nome: "Bia", telefone: "5511912345678", campos: [] };
    const result = checkReadRecipients({ destinatarios: [ana, bia], naoLidas: [] }, lista, new Set());

    expect(result).toMatchObject({
      ok: true,
      leitura: { destinatarios: [{ telefone: "11987654321" }, { telefone: "11912345678" }], telefonesFora: 0 },
    });
  });

  it("reads a correction's lines under their own numbers, and refuses a line it was not sent", () => {
    const sent = { linhas: ["Davi Reis", "11 97654-3210"], numeros: [2, 3], campos: [] };

    expect(checkReadRecipients({ destinatarios: [davi], naoLidas: [] }, sent, null)).toMatchObject({
      ok: true,
      leitura: { destinatarios: [{ linhas: [2, 3], telefone: "11976543210" }], telefonesFora: 0 },
      faltam: [],
    });
    expect(checkReadRecipients({ destinatarios: [joao], naoLidas: [] }, sent, null)).toEqual({
      ok: false,
      problema: "A lista não tem a linha 1. As linhas são: 2, 3.",
    });
  });

  it("refuses a line number the list does not have, back to the model", () => {
    const result = checkReadRecipients({ destinatarios: [{ ...joao, linhas: [9] }], naoLidas: [] }, LISTA, new Set());

    expect(result).toEqual({ ok: false, problema: expect.stringContaining("linha 9") });
  });

  it("refuses a Campo that is not one the list fills", () => {
    const result = checkReadRecipients(
      { destinatarios: [{ ...joao, campos: [{ campo: "data", valor: "15/11" }] }], naoLidas: [] },
      LISTA,
      new Set(),
    );

    expect(result).toEqual({ ok: false, problema: expect.stringContaining("Campo data") });
  });

  it("refuses a value on more than one line or too long", () => {
    const result = checkReadRecipients({ destinatarios: [{ ...joao, nome: "João\nSilva" }], naoLidas: [] }, LISTA, new Set());

    expect(result).toEqual({ ok: false, problema: expect.stringContaining("uma linha") });
  });

  it("refuses more lines in one call than a chunk", () => {
    const many = Array.from({ length: 25 }, (_, i) => `Pessoa ${i}`);
    const result = checkReadRecipients(
      { destinatarios: [], naoLidas: many.map((_, i) => i + 1) },
      { linhas: many, campos: [] },
      new Set(),
    );

    expect(result).toEqual({ ok: false, problema: expect.stringContaining("20 linhas") });
  });

  it("leaves nothing to read on a correction, which re-reads only the lines it names", () => {
    const result = checkReadRecipients({ destinatarios: [joao], naoLidas: [] }, LISTA, null);

    expect(result).toMatchObject({ ok: true, faltam: [] });
  });

  it("says which lines are still to read, counting those read earlier in the turn", () => {
    const read = new Set([4]);
    const result = checkReadRecipients({ destinatarios: [joao, maria], naoLidas: [] }, LISTA, read);

    expect(result).toMatchObject({ ok: true, leitura: { naoLidas: [] }, faltam: [2, 3] });
    expect([...read].sort()).toEqual([1, 4]);
  });
});
