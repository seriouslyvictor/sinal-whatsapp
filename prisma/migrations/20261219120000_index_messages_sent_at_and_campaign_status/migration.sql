-- CreateIndex
CREATE INDEX "messages_sent_at_status_idx" ON "messages"("sent_at", "status");

-- CreateIndex
CREATE INDEX "messages_campaign_id_status_idx" ON "messages"("campaign_id", "status");
