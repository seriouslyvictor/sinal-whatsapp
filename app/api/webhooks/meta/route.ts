import { getMessageSender } from "@/lib/messaging-provider";
import { handleMetaHandshake, handleMetaWebhook } from "@/lib/meta-webhook-request";
import { getPrisma } from "@/lib/prisma";

export async function POST(request: Request) {
  return handleMetaWebhook(request, {
    database: getPrisma(),
    sender: getMessageSender(),
    appSecret: process.env.META_APP_SECRET,
    phoneNumberId: process.env.META_PHONE_NUMBER_ID,
  });
}

export async function GET(request: Request) {
  return handleMetaHandshake(request, { verifyToken: process.env.META_WEBHOOK_VERIFY_TOKEN });
}
