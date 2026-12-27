-- What the Messaging Provider reported about the Número de envio's connection
-- (disconnects, logouts, bans), kept because the provider's own logs rotate.
CREATE TABLE "sender_connection_events" (
    "id" TEXT NOT NULL,
    "provider_account_id" VARCHAR(255) NOT NULL,
    "phone" VARCHAR(20),
    "state" VARCHAR(32) NOT NULL,
    "code" INTEGER,
    "reason" TEXT,
    "ban_expires_at" TIMESTAMP(3),
    "first_seen_at" TIMESTAMP(3) NOT NULL,
    "last_seen_at" TIMESTAMP(3) NOT NULL,
    "repeats" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "sender_connection_events_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "sender_connection_events_account_state_idx" ON "sender_connection_events"("provider_account_id", "state", "last_seen_at");

CREATE INDEX "sender_connection_events_first_seen_at_idx" ON "sender_connection_events"("first_seen_at");
