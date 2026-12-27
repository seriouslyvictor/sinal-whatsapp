-- A status webhook that arrives before the provider message id is stored is held
-- here until the executor stores the id (or the prune job drops it).
CREATE TABLE "pending_message_statuses" (
    "id" TEXT NOT NULL,
    "provider_message_id" VARCHAR(255) NOT NULL,
    "status" VARCHAR(16) NOT NULL,
    "reason" TEXT,
    "occurred_at" TIMESTAMP(3) NOT NULL,
    "received_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "pending_message_statuses_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "pending_message_statuses_provider_message_id_idx" ON "pending_message_statuses"("provider_message_id");

CREATE INDEX "pending_message_statuses_received_at_idx" ON "pending_message_statuses"("received_at");
