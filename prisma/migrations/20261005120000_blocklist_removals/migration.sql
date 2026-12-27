-- CreateTable
CREATE TABLE "blocklist_removals" (
    "id" TEXT NOT NULL,
    "phone" VARCHAR(20) NOT NULL,
    "source" "BlocklistSource" NOT NULL,
    "reason" VARCHAR(255),
    "added_at" TIMESTAMP(3) NOT NULL,
    "removed_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "justification" VARCHAR(500),

    CONSTRAINT "blocklist_removals_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "blocklist_removals_phone_idx" ON "blocklist_removals"("phone");
