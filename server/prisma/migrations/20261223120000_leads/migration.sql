-- CreateTable
CREATE TABLE "Lead" (
    "id" TEXT NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "company" VARCHAR(160) NOT NULL,
    "city" VARCHAR(120) NOT NULL,
    "storeCount" INTEGER,
    "email" VARCHAR(254) NOT NULL,
    "phone" VARCHAR(40),
    "role" VARCHAR(20) NOT NULL,
    "plan" VARCHAR(20),
    "message" VARCHAR(1000),
    "privacyAcceptedAt" TIMESTAMP(3) NOT NULL,
    "ipHash" CHAR(64) NOT NULL,
    "userAgent" VARCHAR(256),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Lead_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Lead_createdAt_idx" ON "Lead"("createdAt");

