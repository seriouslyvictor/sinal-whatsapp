CREATE TABLE "sender_numbers" (
  "id" VARCHAR(255) PRIMARY KEY,
  "provider" VARCHAR(50) NOT NULL DEFAULT 'evolution',
  "active" BOOLEAN NOT NULL DEFAULT false,
  "provider_account_id" VARCHAR(255),
  "credentials" JSONB NOT NULL DEFAULT '{}',
  "phone" VARCHAR(20),
  "connected" BOOLEAN NOT NULL DEFAULT false,
  "checked_at" TIMESTAMP(3),
  "generation" INTEGER NOT NULL DEFAULT 0,
  "request_id" TEXT,
  "method" TEXT,
  "requested_phone" VARCHAR(20),
  "challenge" JSONB,
  "retry_at" TIMESTAMP(3),
  "lease_id" TEXT,
  "lease_until" TIMESTAMP(3),
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL
);
CREATE UNIQUE INDEX "sender_numbers_provider_account_id_key" ON "sender_numbers"("provider_account_id");
-- At most one active row; the module creates/selects the institution's row atomically.
CREATE UNIQUE INDEX "sender_numbers_one_active" ON "sender_numbers"("active") WHERE "active" = true;
INSERT INTO "sender_numbers" ("id", "provider_account_id", "credentials", "active", "created_at", "updated_at")
SELECT 'institution', "instance_id", jsonb_build_object('instanceName', "instance_name", 'instanceId', "instance_id", 'instanceToken', "instance_token"), true, "created_at", "updated_at"
FROM "evolution_connections" WHERE "id" = 'demo';
INSERT INTO "sender_numbers" ("id", "active", "updated_at") VALUES ('institution', true, CURRENT_TIMESTAMP) ON CONFLICT ("id") DO NOTHING;
ALTER TABLE "campaigns" ADD COLUMN "sender_number_id" VARCHAR(255), ADD COLUMN "sender_phone" VARCHAR(20);
-- Historical Envios remain unbound: they must not silently send from a new number.
ALTER TABLE "campaigns" ADD CONSTRAINT "campaigns_sender_number_id_fkey" FOREIGN KEY ("sender_number_id") REFERENCES "sender_numbers"("id") ON DELETE SET NULL ON UPDATE CASCADE;
DROP TABLE "evolution_connections";
