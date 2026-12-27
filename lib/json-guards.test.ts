import { describe, expect, it } from "vitest";

import {
  asRecord,
  asRecordOrEmpty,
  isRecord,
  isStringArray,
  isStringRecord,
  nonEmptyString,
} from "@/lib/json-guards";

describe("isRecord", () => {
  it("accepts plain objects and null-prototype objects", () => {
    expect(isRecord({})).toBe(true);
    expect(isRecord({ a: 1 })).toBe(true);
    expect(isRecord(Object.create(null))).toBe(true);
  });

  it("rejects arrays, null, undefined, and primitives", () => {
    expect(isRecord([])).toBe(false);
    expect(isRecord(["a"])).toBe(false);
    expect(isRecord(null)).toBe(false);
    expect(isRecord(undefined)).toBe(false);
    expect(isRecord("text")).toBe(false);
    expect(isRecord(42)).toBe(false);
    expect(isRecord(true)).toBe(false);
  });
});

describe("asRecord", () => {
  it("returns the same object reference for records", () => {
    const input = { id: "123" };
    expect(asRecord(input)).toBe(input);
  });

  it("returns null for arrays, null, and primitives", () => {
    expect(asRecord([])).toBeNull();
    expect(asRecord([1, 2])).toBeNull();
    expect(asRecord(null)).toBeNull();
    expect(asRecord(undefined)).toBeNull();
    expect(asRecord("abc")).toBeNull();
    expect(asRecord(0)).toBeNull();
    expect(asRecord(false)).toBeNull();
  });
});

describe("asRecordOrEmpty", () => {
  it("returns the same object reference for records", () => {
    const input = { ok: true };
    expect(asRecordOrEmpty(input)).toBe(input);
  });

  it("returns an empty object for arrays, null, and primitives", () => {
    expect(asRecordOrEmpty([])).toEqual({});
    expect(asRecordOrEmpty(["a"])).toEqual({});
    expect(asRecordOrEmpty(null)).toEqual({});
    expect(asRecordOrEmpty(undefined)).toEqual({});
    expect(asRecordOrEmpty("abc")).toEqual({});
    expect(asRecordOrEmpty(123)).toEqual({});
    expect(asRecordOrEmpty(true)).toEqual({});
  });
});

describe("nonEmptyString", () => {
  it("returns non-empty strings unchanged", () => {
    expect(nonEmptyString("hello")).toBe("hello");
    expect(nonEmptyString(" ")).toBe(" ");
  });

  it("returns undefined for empty strings and non-strings", () => {
    expect(nonEmptyString("")).toBeUndefined();
    expect(nonEmptyString(null)).toBeUndefined();
    expect(nonEmptyString(undefined)).toBeUndefined();
    expect(nonEmptyString(123)).toBeUndefined();
    expect(nonEmptyString(true)).toBeUndefined();
    expect(nonEmptyString({})).toBeUndefined();
    expect(nonEmptyString(["a"])).toBeUndefined();
  });
});

describe("isStringArray", () => {
  it("accepts empty and string-only arrays", () => {
    expect(isStringArray([])).toBe(true);
    expect(isStringArray(["a", ""])).toBe(true);
  });

  it("rejects mixed arrays and non-arrays", () => {
    expect(isStringArray(["a", 1])).toBe(false);
    expect(isStringArray([null])).toBe(false);
    expect(isStringArray([undefined])).toBe(false);
    expect(isStringArray("abc")).toBe(false);
    expect(isStringArray({})).toBe(false);
    expect(isStringArray(null)).toBe(false);
  });
});

describe("isStringRecord", () => {
  it("accepts empty objects and objects with string values", () => {
    expect(isStringRecord({})).toBe(true);
    expect(isStringRecord({ nome: "Ana", vazio: "" })).toBe(true);
  });

  it("rejects objects with non-string values, arrays, null, and primitives", () => {
    expect(isStringRecord({ count: 1 })).toBe(false);
    expect(isStringRecord({ missing: undefined })).toBe(false);
    expect(isStringRecord({ empty: null })).toBe(false);
    expect(isStringRecord({ nested: {} })).toBe(false);
    expect(isStringRecord([])).toBe(false);
    expect(isStringRecord(["a"])).toBe(false);
    expect(isStringRecord(null)).toBe(false);
    expect(isStringRecord("text")).toBe(false);
    expect(isStringRecord(42)).toBe(false);
  });
});
