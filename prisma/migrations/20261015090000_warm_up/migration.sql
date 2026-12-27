-- AlterTable
ALTER TABLE "sender_numbers" ADD COLUMN "warm_up_requested" BOOLEAN NOT NULL DEFAULT true;

-- CreateTable
CREATE TABLE "warm_ups" (
    "phone" VARCHAR(20) NOT NULL,
    "started_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "warm_ups_pkey" PRIMARY KEY ("phone")
);
