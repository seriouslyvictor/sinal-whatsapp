import { describe, expect, it } from "vitest";
import { confirmsPhone, connectionMark, becameReady } from "@/lib/sender-number-feedback";

describe("becameReady", () => {
  it("fires only on a not-ready to ready transition", () => {
    expect(becameReady(false, true)).toBe(true);
    expect(becameReady(null, true)).toBe(false);
    expect(becameReady(true, true)).toBe(false);
    expect(becameReady(false, false)).toBe(false);
  });
});

describe("connectionMark", () => {
  const base = { loaded: true, requestError: false, ready: false, pairing: false };
  it("maps each state", () => {
    expect(connectionMark({ ...base, loaded: false }).status).toBe("running");
    expect(connectionMark({ ...base, ready: true })).toEqual({ status: "done", label: "Conectado" });
    expect(connectionMark(base)).toEqual({ status: "failed", label: "Desconectado" });
    expect(connectionMark({ ...base, requestError: true })).toEqual({ status: "pending", label: "Não foi possível verificar" });
    expect(connectionMark({ ...base, state: "unknown" }).status).toBe("pending");
  });
  it("shows pairing as running", () => {
    expect(connectionMark({ ...base, pairing: true })).toEqual({ status: "running", label: "Aguardando conexão" });
  });
});

describe("confirmsPhone", () => {
  it("unlocks only on the number's last four digits", () => {
    expect(confirmsPhone("4300", "5511987654300")).toBe(true);
    expect(confirmsPhone("43-00", "5511987654300")).toBe(true);
    expect(confirmsPhone("430", "5511987654300")).toBe(false);
    expect(confirmsPhone("4301", "5511987654300")).toBe(false);
    expect(confirmsPhone("4300", null)).toBe(false);
  });
});
