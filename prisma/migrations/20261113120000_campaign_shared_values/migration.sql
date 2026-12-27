-- Shared Values (Mesmo valor para todos): Campo name -> the value every Recipient of the Envio gets.
ALTER TABLE "campaigns" ADD COLUMN "shared_values" JSONB;
