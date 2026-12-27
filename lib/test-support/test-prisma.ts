import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@prisma/client";

/**
 * Validates that a Postgres connection string is present, parses as a URL,
 * and targets a test database (database name matching `/test/i`).
 */
export function assertTestDatabaseUrl(
  databaseUrl: string | undefined,
  suiteName: string,
): string {
  const connectionString = databaseUrl?.trim() ?? "";
  if (!connectionString) {
    throw new Error(
      `${suiteName} integration tests need DATABASE_URL pointing at a test database (got missing or empty DATABASE_URL)`,
    );
  }

  let parsed: URL;
  try {
    parsed = new URL(connectionString);
  } catch {
    throw new Error(
      `${suiteName} integration tests need a valid DATABASE_URL pointing at a test database (got invalid URL "${connectionString}")`,
    );
  }

  const databaseName = parsed.pathname.slice(1);
  if (!/test/i.test(databaseName)) {
    throw new Error(
      `${suiteName} integration tests need DATABASE_URL pointing at a test database (got "${databaseName}")`,
    );
  }

  return connectionString;
}

/**
 * Creates a PrismaClient backed by PrismaPg after verifying `process.env.DATABASE_URL`
 * points to a test database.
 */
export function createTestPrismaClient(suiteName: string): PrismaClient {
  const connectionString = assertTestDatabaseUrl(process.env.DATABASE_URL, suiteName);
  return new PrismaClient({
    adapter: new PrismaPg({ connectionString }),
  });
}
