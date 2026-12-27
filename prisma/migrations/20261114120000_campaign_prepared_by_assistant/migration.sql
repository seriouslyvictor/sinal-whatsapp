-- An Envio opened from an Assistente handoff. Only the fact is kept.
ALTER TABLE "campaigns" ADD COLUMN "prepared_by_assistant" BOOLEAN NOT NULL DEFAULT false;
