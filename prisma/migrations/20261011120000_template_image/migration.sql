-- The Template carries the one optional image; Campaign.image_url was never used.
ALTER TABLE "campaigns" DROP COLUMN "image_url";

ALTER TABLE "templates" ADD COLUMN "image_data" BYTEA,
ADD COLUMN "image_type" VARCHAR(32);
