import { describe, expect, it } from "vitest";

import { assertTestDatabaseUrl } from "@/lib/test-support/test-prisma";

describe("assertTestDatabaseUrl", () => {
  it("throws a clear Error naming the suite when DATABASE_URL is unset", () => {
    let caught: unknown;
    try {
      assertTestDatabaseUrl(undefined, "sender-numbers");
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(Error);
    expect(caught).not.toBeInstanceOf(TypeError);
    expect((caught as Error).message).toContain("sender-numbers");
    expect((caught as Error).message).toContain("DATABASE_URL");
  });

  it("throws a clear Error when DATABASE_URL is empty or whitespace", () => {
    expect(() => assertTestDatabaseUrl("", "daily-limit")).toThrowError(
      /daily-limit.*DATABASE_URL/,
    );
    expect(() => assertTestDatabaseUrl("   ", "daily-limit")).toThrowError(
      /daily-limit.*DATABASE_URL/,
    );
  });

  it("throws a clear Error (not TypeError) when DATABASE_URL is malformed", () => {
    let caught: unknown;
    try {
      assertTestDatabaseUrl("not-a-valid-url", "meta-webhook");
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(Error);
    expect(caught).not.toBeInstanceOf(TypeError);
    expect((caught as Error).message).toContain("meta-webhook");
    expect((caught as Error).message).toContain("not-a-valid-url");
  });

  it("throws when the database name does not contain 'test'", () => {
    expect(() =>
      assertTestDatabaseUrl(
        "postgresql://postgres:postgres@localhost:5432/sinal",
        "blocklist",
      ),
    ).toThrowError(/blocklist.*sinal/);

    expect(() =>
      assertTestDatabaseUrl(
        "postgresql://postgres:postgres@localhost:5432/",
        "templates",
      ),
    ).toThrowError(/templates.*""/);

    expect(() =>
      assertTestDatabaseUrl(
        "postgresql://postgres:postgres@test.internal:5432/production",
        "campaign-executor",
      ),
    ).toThrowError(/campaign-executor.*production/);
  });

  it("returns the connection string when the database name matches /test/i", () => {
    const ciUrl = "postgresql://postgres:postgres@localhost:5432/test?schema=public";
    expect(assertTestDatabaseUrl(ciUrl, "blocklist")).toBe(ciUrl);

    const localUrl = "postgresql://postgres:postgres@localhost:5433/sinal_test";
    expect(assertTestDatabaseUrl(localUrl, "templates")).toBe(localUrl);

    const upperUrl = "postgresql://postgres:postgres@localhost:5432/SEND_A_ZAP_TEST";
    expect(assertTestDatabaseUrl(`  ${upperUrl}  `, "campaign-run")).toBe(upperUrl);
  });
});
