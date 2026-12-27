/**
 * Campaign Detail API Routes
 *
 * GET    /api/campaigns/[id] - Get campaign details with messages
 * DELETE /api/campaigns/[id] - Delete a campaign
 */

import { NextRequest, NextResponse } from "next/server";
import { internalErrorResponse } from "@/lib/api-error";
import { getPrisma } from "@/lib/prisma";
import { CampaignStatus, MessageStatus } from "@prisma/client";
import { deliveryProgress, ENVIO_PREVIEW_COUNT } from "@/lib/envio-tracking-view";
import { readFailureBreakdown } from "@/lib/envio-failures";
import { getMessageSender } from "@/lib/messaging-provider";
import { getSendingCaps, readRemainingDailyBudget } from "@/lib/sending-caps";
import { optOutPreview } from "@/lib/opt-out";
import { templateHasImage } from "@/lib/template-image";
import type { TrackedTemplate } from "@/types/envio-tracking";

const TEMPLATE_SELECT = { id: true, name: true, body: true, imageType: true, updatedAt: true } as const;

function trackedTemplate({
  imageType,
  updatedAt,
  ...template
}: { id: string; name: string; body: string; imageType: string | null; updatedAt: Date }): TrackedTemplate {
  return { ...template, hasImage: templateHasImage({ imageType }), updatedAt: updatedAt.toISOString() };
}

interface RouteParams {
  params: Promise<{ id: string }>;
}

/**
 * GET /api/campaigns/[id]
 * Get campaign details with optional message inclusion
 */
export async function GET(request: NextRequest, { params }: RouteParams) {
  try {
    const { id } = await params;
    const { searchParams } = new URL(request.url);
    const includeMessages = searchParams.get("includeMessages") === "true";
    const messageStatus = searchParams.get("messageStatus");
    const messagePage = parseInt(searchParams.get("messagePage") || "1", 10);
    const messageLimit = parseInt(searchParams.get("messageLimit") || "50", 10);

    // Validate pagination
    const validPage = Math.max(1, messagePage);
    const validLimit = Math.min(100, Math.max(1, messageLimit));
    const skip = (validPage - 1) * validLimit;

    // Fetch campaign
    const campaign = await getPrisma().campaign.findUnique({
      where: { id },
      include: includeMessages
        ? {
            template: { select: TEMPLATE_SELECT },
            messages: {
              where:
                messageStatus && Object.values(MessageStatus).includes(messageStatus as MessageStatus)
                  ? { status: messageStatus as MessageStatus }
                  : undefined,
              orderBy: { createdAt: "asc" },
              skip,
              take: validLimit,
            },
            _count: {
              select: { messages: true },
            },
          }
        : {
            template: { select: TEMPLATE_SELECT },
            _count: {
              select: { messages: true },
            },
          },
    });

    if (!campaign) {
      return NextResponse.json(
        { success: false, error: "Campaign not found" },
        { status: 404 }
      );
    }

    // Calculate message stats by status
    const messageStats = await getPrisma().message.groupBy({
      by: ["status"],
      where: { campaignId: id },
      _count: { status: true },
    });

    const statsByStatus = messageStats.reduce(
      (acc, stat) => {
        acc[stat.status] = stat._count.status;
        return acc;
      },
      {} as Record<string, number>
    );

    // Calculate progress percentage
    const totalMessages = campaign._count.messages;
    const deliveredMessages = (statsByStatus.DELIVERED || 0) + (statsByStatus.READ || 0);
    const progressPercent = deliveryProgress({ totalContacts: totalMessages, deliveredCount: deliveredMessages, skippedCount: statsByStatus.SKIPPED || 0 });

    // The pager on the tracking page: the first Recipients' messages, apart from
    // the table's page.
    const previews = includeMessages
      ? await getPrisma().message.findMany({
          where: { campaignId: id, status: { not: MessageStatus.SKIPPED }, renderedMessage: { not: null } },
          orderBy: { createdAt: "asc" },
          take: ENVIO_PREVIEW_COUNT,
          select: { id: true, phone: true, name: true, renderedMessage: true },
        })
      : [];

    // A Rascunho (or a failed Envio) can still be sent from its page, whose
    // confirmation restates what is left of today's Limite de envio.
    const sendable = campaign.status === CampaignStatus.DRAFT || campaign.status === CampaignStatus.FAILED;
    const remainingToday = includeMessages && sendable
      ? await readRemainingDailyBudget(getPrisma(), { caps: getSendingCaps() })
      : null;

    // A Falhou Envio offers Tentar novamente only for what a retry can still send.
    const failures = includeMessages && campaign.status === CampaignStatus.FAILED
      ? await readFailureBreakdown(getPrisma(), id)
      : null;

    return NextResponse.json({
      success: true,
      data: {
        ...campaign,
        failures,
        template: campaign.template && trackedTemplate(campaign.template),
        messageStats: statsByStatus,
        ...(includeMessages && {
          previews: previews.map(({ renderedMessage, ...recipient }) => ({ ...recipient, text: renderedMessage ?? "" })),
          optOut: optOutPreview(getMessageSender().capabilities),
          remainingToday,
        }),
        progress: {
          percent: progressPercent,
          delivered: deliveredMessages,
          total: totalMessages,
        },
      },
      ...(includeMessages && {
        pagination: {
          page: validPage,
          limit: validLimit,
          total: totalMessages,
          totalPages: Math.ceil(totalMessages / validLimit),
        },
      }),
    });
  } catch (error) {
    return internalErrorResponse(
      "[CAMPAIGN] Error fetching campaign:",
      "Failed to fetch campaign",
      error,
    );
  }
}

/**
 * DELETE /api/campaigns/[id]
 * Delete a campaign and all its messages
 *
 * Note: Only allows deletion of DRAFT, COMPLETED, CANCELLED, or FAILED campaigns
 */
export async function DELETE(request: NextRequest, { params }: RouteParams) {
  try {
    const { id } = await params;

    // Fetch campaign to check status
    const campaign = await getPrisma().campaign.findUnique({
      where: { id },
      select: { id: true, status: true, name: true },
    });

    if (!campaign) {
      return NextResponse.json(
        { success: false, error: "Campaign not found" },
        { status: 404 }
      );
    }

    // Prevent deletion of active campaigns
    const activeStatuses: CampaignStatus[] = [
      CampaignStatus.PENDING,
      CampaignStatus.RUNNING,
      CampaignStatus.PAUSED,
    ];

    if (activeStatuses.includes(campaign.status)) {
      return NextResponse.json(
        {
          success: false,
          error: `Cannot delete campaign with status ${campaign.status}. Cancel or complete the campaign first.`,
        },
        { status: 400 }
      );
    }

    // Delete campaign (messages cascade due to onDelete: Cascade). Conditional on
    // the status, so an Envio that started since the check above is kept.
    const { count } = await getPrisma().campaign.deleteMany({
      where: { id, status: { notIn: activeStatuses } },
    });
    if (count === 0) {
      return NextResponse.json(
        { success: false, error: "Campaign changed state; it was not deleted." },
        { status: 409 }
      );
    }

    return NextResponse.json({
      success: true,
      message: `Campaign "${campaign.name}" deleted successfully`,
    });
  } catch (error) {
    return internalErrorResponse(
      "[CAMPAIGN] Error deleting campaign:",
      "Failed to delete campaign",
      error,
    );
  }
}

/**
 * PATCH /api/campaigns/[id]
 * Update campaign settings (only for DRAFT campaigns)
 */
export async function PATCH(request: NextRequest, { params }: RouteParams) {
  try {
    const { id } = await params;
    const body = await request.json();

    // Fetch campaign to check status
    const campaign = await getPrisma().campaign.findUnique({
      where: { id },
      select: { id: true, status: true },
    });

    if (!campaign) {
      return NextResponse.json(
        { success: false, error: "Campaign not found" },
        { status: 404 }
      );
    }

    // Only allow editing DRAFT campaigns
    if (campaign.status !== CampaignStatus.DRAFT) {
      return NextResponse.json(
        {
          success: false,
          error: `Cannot edit campaign with status ${campaign.status}. Only DRAFT campaigns can be edited.`,
        },
        { status: 400 }
      );
    }

    // Allowed fields to update
    const allowedFields = [
      "name",
      "autoRetry",
      "maxRetries",
      "retryDelay",
    ];

    const updateData: Record<string, string | number | boolean> = {};
    for (const field of allowedFields) {
      if (body[field] !== undefined) {
        updateData[field] = body[field];
      }
    }

    if (Object.keys(updateData).length === 0) {
      return NextResponse.json(
        { success: false, error: "No valid fields to update" },
        { status: 400 }
      );
    }

    const updatedCampaign = await getPrisma().campaign.update({
      where: { id },
      data: updateData,
    });

    return NextResponse.json({
      success: true,
      data: updatedCampaign,
    });
  } catch (error) {
    return internalErrorResponse(
      "[CAMPAIGN] Error updating campaign:",
      "Failed to update campaign",
      error,
    );
  }
}
