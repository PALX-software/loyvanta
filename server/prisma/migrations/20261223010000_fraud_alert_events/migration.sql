-- CreateTable
CREATE TABLE "FraudAlertEvent" (
    "id" TEXT NOT NULL,
    "alertId" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "adminId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "FraudAlertEvent_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "FraudAlertEvent_alertId_createdAt_idx" ON "FraudAlertEvent"("alertId", "createdAt");

-- CreateIndex
CREATE INDEX "FraudAlertEvent_adminId_idx" ON "FraudAlertEvent"("adminId");

-- AddForeignKey
ALTER TABLE "FraudAlertEvent" ADD CONSTRAINT "FraudAlertEvent_alertId_fkey" FOREIGN KEY ("alertId") REFERENCES "FraudAlert"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FraudAlertEvent" ADD CONSTRAINT "FraudAlertEvent_adminId_fkey" FOREIGN KEY ("adminId") REFERENCES "Admin"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Keep the reviewer of alerts already reviewed before this table existed.
INSERT INTO "FraudAlertEvent" ("id", "alertId", "action", "adminId", "createdAt")
SELECT 'backfill_' || "id", "id", 'REVIEWED', "reviewedById", "reviewedAt"
FROM "FraudAlert"
WHERE "reviewedAt" IS NOT NULL AND "reviewedById" IS NOT NULL;
