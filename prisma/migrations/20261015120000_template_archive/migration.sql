-- An excluded Template some Envio used is archived instead of deleted. Only active
-- names stay unique, so an archived Template's name can be used again.
ALTER TABLE "templates" ADD COLUMN "active_name" VARCHAR(512),
ADD COLUMN "archived_at" TIMESTAMP(3);

UPDATE "templates" SET "active_name" = "name";

DROP INDEX "templates_name_key";

CREATE UNIQUE INDEX "templates_active_name_key" ON "templates"("active_name");
