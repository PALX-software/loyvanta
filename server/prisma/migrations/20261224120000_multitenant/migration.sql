-- Multitenant: cada plaza comercial es un inquilino aislado (docs/adr-multitenant.md).
-- Toda fila de socio, comercio, cupón, promoción, movimiento, alerta y ejecución del asistente
-- lleva plazaId. Las llaves foráneas compuestas (id, plazaId) impiden en la base que una fila
-- hija apunte a un padre de otra plaza (p. ej. un movimiento de un socio de A en una tienda de B).
-- Backfill: si ya hay datos, todo pasa a la plaza «plaza-principal» (ACTIVE); funciona igual
-- sobre una base vacía.

-- DropForeignKey
ALTER TABLE "Coupon" DROP CONSTRAINT "Coupon_storeId_fkey";

-- DropForeignKey
ALTER TABLE "FraudAlert" DROP CONSTRAINT "FraudAlert_reviewedById_fkey";

-- DropForeignKey
ALTER TABLE "FraudAlert" DROP CONSTRAINT "FraudAlert_storeId_fkey";

-- DropForeignKey
ALTER TABLE "FraudAlert" DROP CONSTRAINT "FraudAlert_userId_fkey";

-- DropForeignKey
ALTER TABLE "FraudAlertEvent" DROP CONSTRAINT "FraudAlertEvent_adminId_fkey";

-- DropForeignKey
ALTER TABLE "FraudAlertEvent" DROP CONSTRAINT "FraudAlertEvent_alertId_fkey";

-- DropForeignKey
ALTER TABLE "Plaza" DROP CONSTRAINT "Plaza_adminId_fkey";

-- DropForeignKey
ALTER TABLE "PointsTransaction" DROP CONSTRAINT "PointsTransaction_storeId_fkey";

-- DropForeignKey
ALTER TABLE "PointsTransaction" DROP CONSTRAINT "PointsTransaction_userId_fkey";

-- DropForeignKey
ALTER TABLE "Promotion" DROP CONSTRAINT "Promotion_storeId_fkey";

-- DropForeignKey
ALTER TABLE "PromotionRedemption" DROP CONSTRAINT "PromotionRedemption_promotionId_fkey";

-- DropForeignKey
ALTER TABLE "PromotionRedemption" DROP CONSTRAINT "PromotionRedemption_userId_fkey";

-- DropForeignKey
ALTER TABLE "UserCoupon" DROP CONSTRAINT "UserCoupon_couponId_fkey";

-- DropForeignKey
ALTER TABLE "UserCoupon" DROP CONSTRAINT "UserCoupon_userId_fkey";

-- DropIndex
DROP INDEX "Plaza_adminId_key";

-- DropIndex
DROP INDEX "User_email_key";

-- Plaza: el antiguo «status» era el avance del perfil (DRAFT | COMPLETE); se conserva como
-- profileStatus. El nuevo status es el del inquilino (DRAFT | ACTIVE | SUSPENDED).
ALTER TABLE "Plaza" RENAME COLUMN "status" TO "profileStatus";
-- Plaza.adminId deja de existir: ahora cada Admin apunta a su plaza (varios por plaza) y todos
-- los administradores existentes pasan a la plaza por omisión (antes veían todo el despliegue).
ALTER TABLE "Plaza" DROP COLUMN "adminId";
ALTER TABLE "Plaza" ADD COLUMN "slug" TEXT, ADD COLUMN "status" TEXT NOT NULL DEFAULT 'DRAFT';
ALTER TABLE "Admin" ADD COLUMN "mustChangePassword" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Retailer" ADD COLUMN "mustChangePassword" BOOLEAN NOT NULL DEFAULT false;
-- Tokens issued before this instant are rejected (they also lack it: everyone signs in again).
ALTER TABLE "Admin" ADD COLUMN "passwordChangedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;
ALTER TABLE "Retailer" ADD COLUMN "passwordChangedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;
ALTER TABLE "User" ADD COLUMN "passwordChangedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

ALTER TABLE "Admin" ADD COLUMN "plazaId" TEXT;
ALTER TABLE "AssistantRun" ADD COLUMN "plazaId" TEXT;
ALTER TABLE "Coupon" ADD COLUMN "plazaId" TEXT;
ALTER TABLE "FraudAlert" ADD COLUMN "plazaId" TEXT;
ALTER TABLE "FraudAlertEvent" ADD COLUMN "plazaId" TEXT;
ALTER TABLE "PointsTransaction" ADD COLUMN "plazaId" TEXT;
ALTER TABLE "Promotion" ADD COLUMN "plazaId" TEXT;
ALTER TABLE "PromotionRedemption" ADD COLUMN "plazaId" TEXT;
ALTER TABLE "Store" ADD COLUMN "plazaId" TEXT;
ALTER TABLE "User" ADD COLUMN "plazaId" TEXT;
ALTER TABLE "UserCoupon" ADD COLUMN "plazaId" TEXT;

-- Plaza por omisión: la más antigua de las existentes o, si no hay ninguna pero sí datos, una nueva.
INSERT INTO "Plaza" ("id", "slug", "name", "status", "profileStatus", "updatedAt")
SELECT 'plaza_principal', 'plaza-principal', 'Plaza principal', 'ACTIVE', 'DRAFT', CURRENT_TIMESTAMP
WHERE NOT EXISTS (SELECT 1 FROM "Plaza") AND (EXISTS (SELECT 1 FROM "Admin") OR EXISTS (SELECT 1 FROM "AssistantRun") OR EXISTS (SELECT 1 FROM "Coupon") OR EXISTS (SELECT 1 FROM "FraudAlert") OR EXISTS (SELECT 1 FROM "FraudAlertEvent") OR EXISTS (SELECT 1 FROM "PointsTransaction") OR EXISTS (SELECT 1 FROM "Promotion") OR EXISTS (SELECT 1 FROM "PromotionRedemption") OR EXISTS (SELECT 1 FROM "Store") OR EXISTS (SELECT 1 FROM "User") OR EXISTS (SELECT 1 FROM "UserCoupon"));

UPDATE "Plaza" SET "slug" = 'plaza-principal', "status" = 'ACTIVE', "name" = COALESCE(NULLIF(btrim("name"), ''), 'Plaza principal')
WHERE "id" = (SELECT "id" FROM "Plaza" ORDER BY "createdAt", "id" LIMIT 1);

-- Otros perfiles de plaza (antes, uno por administrador del mismo despliegue): se conservan como
-- plazas en borrador, sin datos; el operador decide si los borra.
UPDATE "Plaza" SET "slug" = 'plaza-' || substr(md5("id"), 1, 12), "status" = 'DRAFT', "name" = COALESCE(NULLIF(btrim("name"), ''), 'Plaza sin nombre')
WHERE "slug" IS NULL;

UPDATE "Admin" SET "plazaId" = (SELECT "id" FROM "Plaza" WHERE "slug" = 'plaza-principal');
UPDATE "AssistantRun" SET "plazaId" = (SELECT "id" FROM "Plaza" WHERE "slug" = 'plaza-principal');
UPDATE "Coupon" SET "plazaId" = (SELECT "id" FROM "Plaza" WHERE "slug" = 'plaza-principal');
UPDATE "FraudAlert" SET "plazaId" = (SELECT "id" FROM "Plaza" WHERE "slug" = 'plaza-principal');
UPDATE "FraudAlertEvent" SET "plazaId" = (SELECT "id" FROM "Plaza" WHERE "slug" = 'plaza-principal');
UPDATE "PointsTransaction" SET "plazaId" = (SELECT "id" FROM "Plaza" WHERE "slug" = 'plaza-principal');
UPDATE "Promotion" SET "plazaId" = (SELECT "id" FROM "Plaza" WHERE "slug" = 'plaza-principal');
UPDATE "PromotionRedemption" SET "plazaId" = (SELECT "id" FROM "Plaza" WHERE "slug" = 'plaza-principal');
UPDATE "Store" SET "plazaId" = (SELECT "id" FROM "Plaza" WHERE "slug" = 'plaza-principal');
UPDATE "User" SET "plazaId" = (SELECT "id" FROM "Plaza" WHERE "slug" = 'plaza-principal');
UPDATE "UserCoupon" SET "plazaId" = (SELECT "id" FROM "Plaza" WHERE "slug" = 'plaza-principal');

ALTER TABLE "Plaza" ALTER COLUMN "slug" SET NOT NULL, ALTER COLUMN "name" SET NOT NULL;
ALTER TABLE "Plaza" ADD CONSTRAINT "Plaza_status_check" CHECK ("status" IN ('DRAFT', 'ACTIVE', 'SUSPENDED'));
ALTER TABLE "Plaza" ADD CONSTRAINT "Plaza_slug_check" CHECK ("slug" ~ '^[a-z0-9]+(-[a-z0-9]+)*$' AND length("slug") BETWEEN 3 AND 48);

ALTER TABLE "Admin" ALTER COLUMN "plazaId" SET NOT NULL;
ALTER TABLE "AssistantRun" ALTER COLUMN "plazaId" SET NOT NULL;
ALTER TABLE "Coupon" ALTER COLUMN "plazaId" SET NOT NULL;
ALTER TABLE "FraudAlert" ALTER COLUMN "plazaId" SET NOT NULL;
ALTER TABLE "FraudAlertEvent" ALTER COLUMN "plazaId" SET NOT NULL;
ALTER TABLE "PointsTransaction" ALTER COLUMN "plazaId" SET NOT NULL;
ALTER TABLE "Promotion" ALTER COLUMN "plazaId" SET NOT NULL;
ALTER TABLE "PromotionRedemption" ALTER COLUMN "plazaId" SET NOT NULL;
ALTER TABLE "Store" ALTER COLUMN "plazaId" SET NOT NULL;
ALTER TABLE "User" ALTER COLUMN "plazaId" SET NOT NULL;
ALTER TABLE "UserCoupon" ALTER COLUMN "plazaId" SET NOT NULL;

-- CreateTable
CREATE TABLE "SuperAdmin" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "passwordHash" TEXT NOT NULL,
    "mustChangePassword" BOOLEAN NOT NULL DEFAULT true,
    "passwordChangedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "totpSecret" TEXT,
    "totpEnabledAt" TIMESTAMP(3),
    "totpLastStep" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SuperAdmin_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SuperAdminAuditLog" (
    "id" TEXT NOT NULL,
    "superAdminId" TEXT NOT NULL,
    "action" VARCHAR(40) NOT NULL,
    "plazaId" TEXT,
    "targetType" VARCHAR(20),
    "targetId" TEXT,
    "ipHash" CHAR(64) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SuperAdminAuditLog_pkey" PRIMARY KEY ("id")
);

ALTER TABLE "SuperAdminAuditLog" ADD CONSTRAINT "SuperAdminAuditLog_ipHash_check" CHECK ("ipHash" ~ '^[0-9a-f]{64}$');

-- CreateIndex
CREATE UNIQUE INDEX "SuperAdmin_email_key" ON "SuperAdmin"("email");

-- CreateIndex
CREATE INDEX "SuperAdminAuditLog_superAdminId_createdAt_idx" ON "SuperAdminAuditLog"("superAdminId", "createdAt");

-- CreateIndex
CREATE INDEX "SuperAdminAuditLog_plazaId_createdAt_idx" ON "SuperAdminAuditLog"("plazaId", "createdAt");

-- CreateIndex
CREATE INDEX "Admin_plazaId_idx" ON "Admin"("plazaId");

-- CreateIndex
CREATE UNIQUE INDEX "Admin_id_plazaId_key" ON "Admin"("id", "plazaId");

-- CreateIndex
CREATE INDEX "AssistantRun_plazaId_createdAt_idx" ON "AssistantRun"("plazaId", "createdAt");

-- CreateIndex
CREATE INDEX "Coupon_plazaId_idx" ON "Coupon"("plazaId");

-- CreateIndex
CREATE UNIQUE INDEX "Coupon_id_plazaId_key" ON "Coupon"("id", "plazaId");

-- CreateIndex
CREATE INDEX "FraudAlert_plazaId_reviewedAt_createdAt_idx" ON "FraudAlert"("plazaId", "reviewedAt", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "FraudAlert_id_plazaId_key" ON "FraudAlert"("id", "plazaId");

-- CreateIndex
CREATE INDEX "FraudAlertEvent_plazaId_idx" ON "FraudAlertEvent"("plazaId");

-- CreateIndex
CREATE UNIQUE INDEX "Plaza_slug_key" ON "Plaza"("slug");

-- CreateIndex
CREATE INDEX "PointsTransaction_plazaId_type_createdAt_idx" ON "PointsTransaction"("plazaId", "type", "createdAt");

-- CreateIndex
CREATE INDEX "Promotion_plazaId_idx" ON "Promotion"("plazaId");

-- CreateIndex
CREATE UNIQUE INDEX "Promotion_id_plazaId_key" ON "Promotion"("id", "plazaId");

-- CreateIndex
CREATE INDEX "PromotionRedemption_plazaId_idx" ON "PromotionRedemption"("plazaId");

-- CreateIndex
CREATE INDEX "Store_plazaId_idx" ON "Store"("plazaId");

-- CreateIndex
CREATE UNIQUE INDEX "Store_id_plazaId_key" ON "Store"("id", "plazaId");

-- CreateIndex
CREATE UNIQUE INDEX "User_plazaId_email_key" ON "User"("plazaId", "email");

-- CreateIndex
CREATE UNIQUE INDEX "User_id_plazaId_key" ON "User"("id", "plazaId");

-- CreateIndex
CREATE INDEX "UserCoupon_plazaId_idx" ON "UserCoupon"("plazaId");

-- AddForeignKey
ALTER TABLE "User" ADD CONSTRAINT "User_plazaId_fkey" FOREIGN KEY ("plazaId") REFERENCES "Plaza"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Admin" ADD CONSTRAINT "Admin_plazaId_fkey" FOREIGN KEY ("plazaId") REFERENCES "Plaza"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Store" ADD CONSTRAINT "Store_plazaId_fkey" FOREIGN KEY ("plazaId") REFERENCES "Plaza"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Coupon" ADD CONSTRAINT "Coupon_plazaId_fkey" FOREIGN KEY ("plazaId") REFERENCES "Plaza"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Coupon" ADD CONSTRAINT "Coupon_storeId_plazaId_fkey" FOREIGN KEY ("storeId", "plazaId") REFERENCES "Store"("id", "plazaId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "UserCoupon" ADD CONSTRAINT "UserCoupon_plazaId_fkey" FOREIGN KEY ("plazaId") REFERENCES "Plaza"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "UserCoupon" ADD CONSTRAINT "UserCoupon_userId_plazaId_fkey" FOREIGN KEY ("userId", "plazaId") REFERENCES "User"("id", "plazaId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "UserCoupon" ADD CONSTRAINT "UserCoupon_couponId_plazaId_fkey" FOREIGN KEY ("couponId", "plazaId") REFERENCES "Coupon"("id", "plazaId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PointsTransaction" ADD CONSTRAINT "PointsTransaction_plazaId_fkey" FOREIGN KEY ("plazaId") REFERENCES "Plaza"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PointsTransaction" ADD CONSTRAINT "PointsTransaction_userId_plazaId_fkey" FOREIGN KEY ("userId", "plazaId") REFERENCES "User"("id", "plazaId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PointsTransaction" ADD CONSTRAINT "PointsTransaction_storeId_plazaId_fkey" FOREIGN KEY ("storeId", "plazaId") REFERENCES "Store"("id", "plazaId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Promotion" ADD CONSTRAINT "Promotion_plazaId_fkey" FOREIGN KEY ("plazaId") REFERENCES "Plaza"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Promotion" ADD CONSTRAINT "Promotion_storeId_plazaId_fkey" FOREIGN KEY ("storeId", "plazaId") REFERENCES "Store"("id", "plazaId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PromotionRedemption" ADD CONSTRAINT "PromotionRedemption_plazaId_fkey" FOREIGN KEY ("plazaId") REFERENCES "Plaza"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PromotionRedemption" ADD CONSTRAINT "PromotionRedemption_promotionId_plazaId_fkey" FOREIGN KEY ("promotionId", "plazaId") REFERENCES "Promotion"("id", "plazaId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PromotionRedemption" ADD CONSTRAINT "PromotionRedemption_userId_plazaId_fkey" FOREIGN KEY ("userId", "plazaId") REFERENCES "User"("id", "plazaId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AssistantRun" ADD CONSTRAINT "AssistantRun_plazaId_fkey" FOREIGN KEY ("plazaId") REFERENCES "Plaza"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FraudAlert" ADD CONSTRAINT "FraudAlert_plazaId_fkey" FOREIGN KEY ("plazaId") REFERENCES "Plaza"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FraudAlert" ADD CONSTRAINT "FraudAlert_storeId_plazaId_fkey" FOREIGN KEY ("storeId", "plazaId") REFERENCES "Store"("id", "plazaId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FraudAlert" ADD CONSTRAINT "FraudAlert_userId_plazaId_fkey" FOREIGN KEY ("userId", "plazaId") REFERENCES "User"("id", "plazaId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FraudAlert" ADD CONSTRAINT "FraudAlert_reviewedById_plazaId_fkey" FOREIGN KEY ("reviewedById", "plazaId") REFERENCES "Admin"("id", "plazaId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FraudAlertEvent" ADD CONSTRAINT "FraudAlertEvent_plazaId_fkey" FOREIGN KEY ("plazaId") REFERENCES "Plaza"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FraudAlertEvent" ADD CONSTRAINT "FraudAlertEvent_alertId_plazaId_fkey" FOREIGN KEY ("alertId", "plazaId") REFERENCES "FraudAlert"("id", "plazaId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FraudAlertEvent" ADD CONSTRAINT "FraudAlertEvent_adminId_plazaId_fkey" FOREIGN KEY ("adminId", "plazaId") REFERENCES "Admin"("id", "plazaId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SuperAdminAuditLog" ADD CONSTRAINT "SuperAdminAuditLog_superAdminId_fkey" FOREIGN KEY ("superAdminId") REFERENCES "SuperAdmin"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SuperAdminAuditLog" ADD CONSTRAINT "SuperAdminAuditLog_plazaId_fkey" FOREIGN KEY ("plazaId") REFERENCES "Plaza"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
