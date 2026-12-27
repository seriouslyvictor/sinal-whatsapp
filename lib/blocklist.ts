import { Prisma, type PrismaClient } from "@prisma/client";

import { isOptOut, toBlocklistRow, toBlocklistRows } from "@/lib/blocklist-view";
import { getPrisma } from "@/lib/prisma";
import { validatePhone } from "@/lib/phone-validator";
import type {
  ImportInvalidRow,
  ImportNumbersRequest,
  ImportNumbersResponse,
  IncludeNumberRequest,
  IncludeNumberResponse,
  BlocklistRow,
  RemoveNumbersRequest,
  RemoveNumbersResponse,
} from "@/types/blocklist";

export type BlocklistDependencies = {
  database: PrismaClient;
};

const REASON_MAX = 255;
const JUSTIFICATION_MAX = 500;

function blankToNull(value: string | undefined, max: number): string | null {
  const trimmed = value?.trim() ?? "";
  return trimmed === "" ? null : trimmed.slice(0, max);
}

export function createBlocklist({ database }: BlocklistDependencies) {
  async function listRows(): Promise<BlocklistRow[]> {
    return toBlocklistRows(await database.blocklist.findMany());
  }

  /** Staff include one number. A number already on the list (any source) is reported, not an error. */
  async function includeNumber({ phone, reason }: IncludeNumberRequest): Promise<IncludeNumberResponse> {
    const checked = validatePhone(phone);
    if (!checked.isValid) {
      return { status: "invalid", error: checked.error ?? "Número de telefone inválido." };
    }
    const normalized = checked.normalized;

    const existing = await database.blocklist.findUnique({ where: { phone: normalized } });
    if (existing) return { status: "duplicate", row: toBlocklistRow(existing) };

    try {
      const created = await database.blocklist.create({
        data: { phone: normalized, source: "MANUAL", reason: blankToNull(reason, REASON_MAX) },
      });
      return { status: "added", row: toBlocklistRow(created) };
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
        const winner = await database.blocklist.findUnique({ where: { phone: normalized } });
        if (winner) return { status: "duplicate", row: toBlocklistRow(winner) };
      }
      throw error;
    }
  }

  /** Staff include a spreadsheet's phones. `dryRun` only counts; nothing is written. */
  async function importNumbers({ phones, dryRun }: ImportNumbersRequest): Promise<ImportNumbersResponse> {
    const invalid: ImportInvalidRow[] = [];
    const distinct = new Set<string>();
    for (const { rowNumber, value } of phones) {
      const checked = validatePhone(value);
      if (checked.isValid) distinct.add(checked.normalized);
      else invalid.push({ rowNumber, value, error: checked.error ?? "Número de telefone inválido." });
    }

    const candidates = [...distinct];
    const onList = await database.blocklist.findMany({
      where: { phone: { in: candidates } },
      select: { phone: true },
    });
    const alreadyListed = new Set(onList.map((entry) => entry.phone));
    const fresh = candidates.filter((phone) => !alreadyListed.has(phone));
    const duplicateCount = candidates.length - fresh.length;

    if (dryRun || fresh.length === 0) {
      return { newCount: fresh.length, duplicateCount, invalid, added: [] };
    }

    await database.blocklist.createMany({
      data: fresh.map((phone) => ({ phone, source: "MANUAL" as const })),
      skipDuplicates: true,
    });
    const added = await database.blocklist.findMany({
      where: { phone: { in: fresh }, source: "MANUAL" },
    });
    return {
      newCount: added.length,
      duplicateCount: candidates.length - added.length,
      invalid,
      added: toBlocklistRows(added),
    };
  }

  /**
   * Take numbers off the list. Opt-outs (Pediu para não receber) need a
   * justification; each removal leaves a BlocklistRemoval record behind.
   */
  async function removeEntries({ ids, justification }: RemoveNumbersRequest): Promise<RemoveNumbersResponse> {
    const note = blankToNull(justification, JUSTIFICATION_MAX);
    return database.$transaction(async (tx) => {
      const entries = await tx.blocklist.findMany({ where: { id: { in: ids } } });

      const optOutCount = entries.filter((entry) => isOptOut(entry.source)).length;
      if (optOutCount > 0 && note === null) {
        return {
          code: "justification_required" as const,
          optOutCount,
          error:
            optOutCount === 1
              ? "Esta pessoa pediu para não receber avisos. Informe por que ela pode voltar a receber."
              : `${optOutCount} pessoas pediram para não receber avisos. Informe por que elas podem voltar a receber.`,
        };
      }
      if (entries.length === 0) return { removed: 0, removedIds: [] };

      await tx.blocklistRemoval.createMany({
        data: entries.map((entry) => ({
          phone: entry.phone,
          source: entry.source,
          reason: entry.reason,
          addedAt: entry.addedAt,
          justification: note,
        })),
      });
      await tx.blocklist.deleteMany({ where: { id: { in: entries.map((entry) => entry.id) } } });
      return { removed: entries.length, removedIds: entries.map((entry) => entry.id) };
    });
  }

  return { listRows, includeNumber, importNumbers, removeEntries };
}

export type Blocklist = ReturnType<typeof createBlocklist>;

let blocklist: Blocklist | null = null;

/** The installation's Não enviar para module. */
export function getBlocklist(): Blocklist {
  blocklist ??= createBlocklist({ database: getPrisma() });
  return blocklist;
}
