-- Templates gain structured Variables, a category and an approval status.
-- The table was unused, so its rows are dropped rather than migrated.
DROP TABLE "templates";

-- CreateEnum
CREATE TYPE "TemplateCategory" AS ENUM ('UTILITY');

-- CreateEnum
CREATE TYPE "TemplateApprovalStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED');

-- CreateTable
CREATE TABLE "templates" (
    "id" TEXT NOT NULL,
    "name" VARCHAR(512) NOT NULL,
    "body" TEXT NOT NULL,
    "variables" JSONB NOT NULL,
    "category" "TemplateCategory" NOT NULL DEFAULT 'UTILITY',
    "approval_status" "TemplateApprovalStatus" NOT NULL,
    "approval_simulated" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "templates_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "templates_name_key" ON "templates"("name");
