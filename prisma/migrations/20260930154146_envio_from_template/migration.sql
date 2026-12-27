-- The demo Campaigns have free text and no Template, so they are wiped rather than migrated.
DELETE FROM "campaign_events";
DELETE FROM "messages";
DELETE FROM "campaigns";

/*
  Warnings:

  - You are about to drop the column `batch_delay` on the `campaigns` table. All the data in the column will be lost.
  - You are about to drop the column `batch_size` on the `campaigns` table. All the data in the column will be lost.
  - You are about to drop the column `instance_name` on the `campaigns` table. All the data in the column will be lost.
  - You are about to drop the column `message_delay` on the `campaigns` table. All the data in the column will be lost.
  - You are about to drop the column `message_template` on the `campaigns` table. All the data in the column will be lost.
  - Added the required column `created_by` to the `campaigns` table without a default value. This is not possible if the table is not empty.
  - Added the required column `template_id` to the `campaigns` table without a default value. This is not possible if the table is not empty.

*/
-- AlterTable
ALTER TABLE "campaigns" DROP COLUMN "batch_delay",
DROP COLUMN "batch_size",
DROP COLUMN "instance_name",
DROP COLUMN "message_delay",
DROP COLUMN "message_template",
ADD COLUMN     "created_by" TEXT NOT NULL,
ADD COLUMN     "phone_column" TEXT,
ADD COLUMN     "template_id" TEXT NOT NULL;

-- CreateIndex
CREATE INDEX "campaigns_template_id_idx" ON "campaigns"("template_id");

-- AddForeignKey
ALTER TABLE "campaigns" ADD CONSTRAINT "campaigns_template_id_fkey" FOREIGN KEY ("template_id") REFERENCES "templates"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
