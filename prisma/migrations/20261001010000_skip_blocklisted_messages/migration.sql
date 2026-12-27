ALTER TYPE "MessageStatus" ADD VALUE 'SKIPPED';
ALTER TABLE "messages" ADD COLUMN "skip_reason" VARCHAR(64);
ALTER TABLE "campaigns" ADD COLUMN "skipped_count" INTEGER NOT NULL DEFAULT 0;
