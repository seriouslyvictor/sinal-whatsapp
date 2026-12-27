CREATE TYPE "BlocklistSource" AS ENUM ('OPT_OUT_BUTTON', 'OPT_OUT_KEYWORD', 'MANUAL');
ALTER TABLE "blocklist" ADD COLUMN "source" "BlocklistSource" NOT NULL DEFAULT 'MANUAL';
ALTER TABLE "messages" ADD COLUMN "send_attempted_at" TIMESTAMP(3);
