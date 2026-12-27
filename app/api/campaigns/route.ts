/**
 * Campaign API Routes
 *
 * GET  /api/campaigns - List all campaigns with pagination and date filtering
 * POST /api/campaigns - Create a DRAFT Envio from a Modelo and a Planilha
 */

import { NextRequest, NextResponse } from "next/server";
import { Prisma } from "@prisma/client";
import { CampaignStatus } from "@prisma/client";

import { internalErrorResponse } from "@/lib/api-error";
import { getPrisma } from "@/lib/prisma";
import { createCampaignIntake } from "@/lib/campaign-intake";
import { getSenderNumbers } from "@/lib/sender-number-runtime";
import { getMessageSender } from "@/lib/messaging-provider";
import { NEEDS_ACTION_STATUSES } from "@/lib/envio-list-view";
import { parseCreateEnvioBody } from "@/lib/envio-request";
import type { CreateEnvioResponse } from "@/types/envio";

/** The office's shared account; per-user accounts come later. */
const SHARED_ACCOUNT = "conta-compartilhada";

const DEFAULT_PAGE_SIZE = 20;
const MAX_PAGE_SIZE = 100;

function buildDateRangeFilter(
  dateFrom: string | null,
  dateTo: string | null
): Prisma.DateTimeFilter | undefined {
  if (!dateFrom && !dateTo) return undefined;

  const filter: Prisma.DateTimeFilter = {};

  if (dateFrom) {
    filter.gte = new Date(dateFrom);
  }

  if (dateTo) {
    const endDate = new Date(dateTo);
    endDate.setDate(endDate.getDate() + 1);
    filter.lt = endDate;
  }

  return filter;
}

/**
 * GET /api/campaigns
 * List campaigns with optional pagination, status filter, and date range
 */
export async function GET(request: NextRequest): Promise<NextResponse> {
  try {
    const { searchParams } = new URL(request.url);
    const page = Math.max(1, parseInt(searchParams.get("page") || "1", 10));
    const limit = Math.min(MAX_PAGE_SIZE, Math.max(1, parseInt(searchParams.get("limit") || String(DEFAULT_PAGE_SIZE), 10)));
    const status = searchParams.get("status") as CampaignStatus | null;
    const dateFrom = searchParams.get("dateFrom");
    const dateTo = searchParams.get("dateTo");

    const skip = (page - 1) * limit;

    const where: Prisma.CampaignWhereInput = {
      ...(status && { status }),
      ...(buildDateRangeFilter(dateFrom, dateTo) && {
        createdAt: buildDateRangeFilter(dateFrom, dateTo),
      }),
    };

    // The list is grouped "Precisa de você" then "Histórico" across ALL pages: needs-action Envios
    // come first, newest first, then the rest, newest first. A page is a slice of that order, so
    // an Envio that needs the Operator never hides on a later page, whatever the status filter.
    const include = {
      _count: { select: { messages: true } },
      template: { select: { id: true, name: true } },
    } satisfies Prisma.CampaignInclude;
    const needsWhere: Prisma.CampaignWhereInput = { AND: [where, { status: { in: NEEDS_ACTION_STATUSES } }] };
    const historyWhere: Prisma.CampaignWhereInput = { AND: [where, { status: { notIn: NEEDS_ACTION_STATUSES } }] };
    const [needsTotal, historyTotal] = await Promise.all([
      getPrisma().campaign.count({ where: needsWhere }),
      getPrisma().campaign.count({ where: historyWhere }),
    ]);
    const total = needsTotal + historyTotal;
    const needsTake = Math.max(0, Math.min(limit, needsTotal - skip));
    const historyTake = limit - needsTake;
    const historySkip = Math.max(0, skip - needsTotal);
    const [needsRows, historyRows] = await Promise.all([
      needsTake > 0
        ? getPrisma().campaign.findMany({ where: needsWhere, orderBy: { createdAt: "desc" }, skip, take: needsTake, include })
        : [],
      historyTake > 0 && historySkip < historyTotal
        ? getPrisma().campaign.findMany({ where: historyWhere, orderBy: { createdAt: "desc" }, skip: historySkip, take: historyTake, include })
        : [],
    ]);
    const campaigns = [...needsRows, ...historyRows];

    // Per-status Mensagem counts, so the list answers "how many arrived" from the
    // Mensagens themselves, like the Envio's own screen, not from stored counters.
    const grouped = campaigns.length === 0 ? [] : await getPrisma().message.groupBy({
      by: ["campaignId", "status"],
      where: { campaignId: { in: campaigns.map((campaign) => campaign.id) } },
      _count: { status: true },
    });
    const statsByCampaign = new Map<string, Record<string, number>>();
    for (const row of grouped) {
      const stats = statsByCampaign.get(row.campaignId) ?? {};
      stats[row.status] = row._count.status;
      statsByCampaign.set(row.campaignId, stats);
    }

    return NextResponse.json({
      success: true,
      data: campaigns.map((campaign) => ({ ...campaign, messageStats: statsByCampaign.get(campaign.id) ?? {} })),
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit),
      },
    });
  } catch (error) {
    return internalErrorResponse(
      "[CAMPAIGNS] Error listing campaigns:",
      "Failed to list campaigns",
      error,
    );
  }
}

/**
 * POST /api/campaigns
 * Parses the body and formats the result; every intake rule lives in
 * lib/campaign-intake.ts (send preparation).
 */
export async function POST(request: NextRequest): Promise<NextResponse<CreateEnvioResponse>> {
  const body: unknown = await request.json().catch(() => null);
  const parsed = parseCreateEnvioBody(body);
  if (!parsed.ok) {
    return NextResponse.json({ success: false, error: parsed.error }, { status: 400 });
  }

  try {
    const sender = getMessageSender();
    const result = await createCampaignIntake({
      database: getPrisma(),
      senderNumbers: getSenderNumbers(),
      findWithoutWhatsApp: sender.findWithoutWhatsApp?.bind(sender),
    }).createEnvio({
      ...parsed.input,
      createdBy: SHARED_ACCOUNT,
    });

    if (result.ok) {
      return NextResponse.json({
        success: true,
        data: result.campaign,
        preparation: result.preparation,
      });
    }
    const status = result.reason === "template_not_found" ? 404 : result.reason === "nothing_ready" || result.reason === "over_sending_cap" || result.reason === "invalid_shared_value" ? 422 : 409;
    return NextResponse.json(
      {
        success: false,
        error: result.message,
        ...("preparation" in result ? { preparation: result.preparation } : {}),
      },
      { status },
    );
  } catch (error) {
    console.error("[CAMPAIGNS] Error creating campaign:", error);
    return NextResponse.json(
      { success: false, error: "Não foi possível criar o envio" },
      { status: 500 },
    );
  }
}
