import { randomInt } from "node:crypto";

import type { BlocklistSource } from "@prisma/client";
import { afterAll, afterEach, describe, expect, it } from "vitest";

import { createBlocklist } from "@/lib/blocklist";
import { validatePhone } from "@/lib/phone-validator";
import { createTestPrismaClient } from "@/lib/test-support/test-prisma";

// Runs against a real, migrated Postgres, like CI.
const prisma = createTestPrismaClient("blocklist");
const blocklist = createBlocklist({ database: prisma });

const usedPhones: string[] = [];

/** A valid, unique Brazilian mobile in the form the Blocklist stores (5511...). */
function uniquePhone(): string {
  for (;;) {
    const raw = `119${String(randomInt(0, 100_000_000)).padStart(8, "0")}`;
    const checked = validatePhone(raw);
    if (checked.isValid && !usedPhones.includes(checked.normalized)) {
      usedPhones.push(checked.normalized);
      return checked.normalized;
    }
  }
}

async function seed(source: BlocklistSource, reason: string | null = null) {
  const phone = uniquePhone();
  const entry = await prisma.blocklist.create({
    data: { phone, source, reason, addedAt: new Date("2026-09-01T12:00:00Z") },
  });
  return entry;
}

afterEach(async () => {
  const phones = usedPhones.splice(0);
  await prisma.blocklist.deleteMany({ where: { phone: { in: phones } } });
  await prisma.blocklistRemoval.deleteMany({ where: { phone: { in: phones } } });
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe("includeNumber", () => {
  it("adds a MANUAL entry with a trimmed Motivo, storing the normalized phone", async () => {
    const phone = uniquePhone();
    const result = await blocklist.includeNumber({ phone: `+${phone}`, reason: "  Pediu na secretaria  " });

    expect(result.status).toBe("added");
    if (result.status !== "added") return;
    expect(result.row).toMatchObject({ source: "Incluído pela equipe", optedOut: false, reason: "Pediu na secretaria" });
    const stored = await prisma.blocklist.findUnique({ where: { phone } });
    expect(stored).toMatchObject({ source: "MANUAL", reason: "Pediu na secretaria", id: result.row.id });
  });

  it("stores a blank Motivo as null", async () => {
    const phone = uniquePhone();
    await blocklist.includeNumber({ phone, reason: "   " });
    expect((await prisma.blocklist.findUnique({ where: { phone } }))?.reason).toBeNull();
  });

  it("rejects an invalid phone without writing", async () => {
    const before = await prisma.blocklist.count();
    const result = await blocklist.includeNumber({ phone: "123" });

    expect(result.status).toBe("invalid");
    if (result.status === "invalid") expect(result.error).not.toBe("");
    expect(await prisma.blocklist.count()).toBe(before);
  });

  it("reports a number already on the list, whatever its source, as a duplicate", async () => {
    const optOut = await seed("OPT_OUT_KEYWORD");

    const result = await blocklist.includeNumber({ phone: optOut.phone, reason: "outro motivo" });

    expect(result.status).toBe("duplicate");
    if (result.status !== "duplicate") return;
    expect(result.row.id).toBe(optOut.id);
    expect(result.row.optedOut).toBe(true);
    expect((await prisma.blocklist.findUnique({ where: { id: optOut.id } }))?.reason).toBeNull();
  });

  it("treats two simultaneous includes of the same number as one add and one duplicate", async () => {
    const phone = uniquePhone();
    const results = await Promise.all([blocklist.includeNumber({ phone }), blocklist.includeNumber({ phone })]);

    expect(results.map((r) => r.status).sort()).toEqual(["added", "duplicate"]);
    expect(await prisma.blocklist.count({ where: { phone } })).toBe(1);
  });
});

describe("listRows", () => {
  it("lists newest first with the opt-out flag", async () => {
    const old = await seed("OPT_OUT_BUTTON");
    const fresh = await blocklist.includeNumber({ phone: uniquePhone() });
    if (fresh.status !== "added") throw new Error("setup failed");

    const rows = await blocklist.listRows();
    const ids = rows.map((r) => r.id);

    expect(ids.indexOf(fresh.row.id)).toBeLessThan(ids.indexOf(old.id));
    expect(rows.find((r) => r.id === old.id)?.optedOut).toBe(true);
  });
});

describe("importNumbers", () => {
  it("previews new, duplicate and invalid counts without writing anything", async () => {
    const existing = await seed("MANUAL");
    const fresh = uniquePhone();
    const before = await prisma.blocklist.count();

    const result = await blocklist.importNumbers({
      dryRun: true,
      phones: [
        { rowNumber: 2, value: fresh },
        { rowNumber: 3, value: existing.phone },
        { rowNumber: 4, value: "abc" },
      ],
    });

    expect(result).toMatchObject({ newCount: 1, duplicateCount: 1, added: [] });
    expect(result.invalid).toEqual([{ rowNumber: 4, value: "abc", error: expect.any(String) }]);
    expect(await prisma.blocklist.count()).toBe(before);
    expect(await prisma.blocklist.findUnique({ where: { phone: fresh } })).toBeNull();
  });

  it("writes MANUAL entries on a real run, counting a number repeated in the file once", async () => {
    const existing = await seed("OPT_OUT_BUTTON");
    const a = uniquePhone();
    const b = uniquePhone();

    const result = await blocklist.importNumbers({
      dryRun: false,
      phones: [
        { rowNumber: 2, value: a },
        { rowNumber: 3, value: `+${a}` },
        { rowNumber: 4, value: b },
        { rowNumber: 5, value: existing.phone },
        { rowNumber: 6, value: "" },
      ],
    });

    expect(result.newCount).toBe(2);
    expect(result.duplicateCount).toBe(1);
    expect(result.invalid).toEqual([{ rowNumber: 6, value: "", error: expect.any(String) }]);
    expect(result.added).toHaveLength(2);
    expect(result.added.every((row) => row.source === "Incluído pela equipe" && !row.optedOut)).toBe(true);
    const stored = await prisma.blocklist.findMany({ where: { phone: { in: [a, b] } } });
    expect(stored.map((e) => e.source)).toEqual(["MANUAL", "MANUAL"]);
    expect((await prisma.blocklist.findUnique({ where: { id: existing.id } }))?.source).toBe("OPT_OUT_BUTTON");
  });
});

describe("removeEntries", () => {
  it("removes a staff-added number without a justification, leaving a record", async () => {
    const entry = await seed("MANUAL", "Pediu na secretaria");

    const result = await blocklist.removeEntries({ ids: [entry.id] });

    expect(result).toEqual({ removed: 1, removedIds: [entry.id] });
    expect(await prisma.blocklist.findUnique({ where: { id: entry.id } })).toBeNull();
    const record = await prisma.blocklistRemoval.findFirst({ where: { phone: entry.phone } });
    expect(record).toMatchObject({ source: "MANUAL", reason: "Pediu na secretaria", justification: null });
  });

  it("rejects removing an opt-out without a justification and changes nothing", async () => {
    const entry = await seed("OPT_OUT_KEYWORD");

    for (const justification of [undefined, "", "   "]) {
      const result = await blocklist.removeEntries({ ids: [entry.id], justification });
      expect(result).toMatchObject({ code: "justification_required", optOutCount: 1 });
      if ("error" in result) expect(result.error).not.toBe("");
    }

    expect(await prisma.blocklist.findUnique({ where: { id: entry.id } })).not.toBeNull();
    expect(await prisma.blocklistRemoval.count({ where: { phone: entry.phone } })).toBe(0);
  });

  it("removes an opt-out with a justification and keeps the record after the row is gone", async () => {
    const entry = await seed("OPT_OUT_BUTTON");
    const before = Date.now();

    const result = await blocklist.removeEntries({
      ids: [entry.id],
      justification: "  Nova matrícula com autorização de WhatsApp  ",
    });

    expect(result).toEqual({ removed: 1, removedIds: [entry.id] });
    expect(await prisma.blocklist.findUnique({ where: { id: entry.id } })).toBeNull();
    const record = await prisma.blocklistRemoval.findFirstOrThrow({ where: { phone: entry.phone } });
    expect(record.source).toBe("OPT_OUT_BUTTON");
    expect(record.addedAt).toEqual(entry.addedAt);
    expect(record.justification).toBe("Nova matrícula com autorização de WhatsApp");
    expect(record.removedAt.getTime()).toBeGreaterThanOrEqual(before - 1000);
  });

  it("in a mixed batch, rejects all of it when an opt-out lacks a justification, then removes all with one", async () => {
    const manual = await seed("MANUAL");
    const optOutA = await seed("OPT_OUT_BUTTON");
    const optOutB = await seed("OPT_OUT_KEYWORD");
    const ids = [manual.id, optOutA.id, optOutB.id];

    const rejected = await blocklist.removeEntries({ ids });
    expect(rejected).toMatchObject({ code: "justification_required", optOutCount: 2 });
    expect(await prisma.blocklist.count({ where: { id: { in: ids } } })).toBe(3);

    const accepted = await blocklist.removeEntries({ ids, justification: "Nova matrícula" });
    expect(accepted).toMatchObject({ removed: 3 });
    expect(await prisma.blocklist.count({ where: { id: { in: ids } } })).toBe(0);
    const records = await prisma.blocklistRemoval.findMany({ where: { phone: { in: usedPhones } } });
    expect(records.map((r) => r.source).sort()).toEqual(["MANUAL", "OPT_OUT_BUTTON", "OPT_OUT_KEYWORD"]);
  });

  it("skips ids that are no longer on the list", async () => {
    const entry = await seed("MANUAL");

    const result = await blocklist.removeEntries({
      ids: [entry.id, "00000000-0000-4000-8000-000000000000"],
    });

    expect(result).toEqual({ removed: 1, removedIds: [entry.id] });
  });

  it("lets a removed number be added again, as a later opt-out would", async () => {
    const entry = await seed("OPT_OUT_KEYWORD");
    await blocklist.removeEntries({ ids: [entry.id], justification: "Nova matrícula" });

    const again = await prisma.blocklist.createMany({
      data: [{ phone: entry.phone, source: "OPT_OUT_KEYWORD" }],
      skipDuplicates: true,
    });

    expect(again.count).toBe(1);
  });
});
