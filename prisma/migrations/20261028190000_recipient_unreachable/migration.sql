-- A Message whose Recipient the provider refused for good (no WhatsApp on the
-- number); neither a retry nor Tentar novamente sends it again.
ALTER TABLE "messages" ADD COLUMN "recipient_unreachable" BOOLEAN NOT NULL DEFAULT false;
