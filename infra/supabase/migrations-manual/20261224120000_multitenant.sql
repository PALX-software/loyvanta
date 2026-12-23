-- Migración incremental 20261224120000_multitenant para el proyecto Supabase dedicado de Loyvanta.
-- Generado con: python3 infra/supabase/dedicated-setup.py --incremental 20261224120000_multitenant
-- Lo ejecuta un operador autorizado (rol postgres), nunca la cuenta del runtime.
-- Idempotente: si la migración ya está registrada (terminada, sin revertir y con el mismo
-- checksum) y sus tablas existen, no cambia nada.
-- Si algo no cuadra (estado intermedio o permisos inesperados), revierte la transacción.

BEGIN;

SET LOCAL lock_timeout = '5s';

SET LOCAL search_path TO loyvanta;

DO $guard$ BEGIN
  IF to_regclass('loyvanta."_prisma_migrations"') IS NULL OR to_regrole('loyvanta_runtime') IS NULL THEN
    RAISE EXCEPTION 'El proyecto no está inicializado con dedicated-setup.py; abortar';
  END IF;
  IF (SELECT count(DISTINCT migration_name) FROM loyvanta."_prisma_migrations"
      WHERE migration_name IN ('20261110024725_init','20261110025254_assistant_runs','20261222203910_points_multiplier','20261222230000_fraud_alerts','20261223010000_fraud_alert_events','20261223020000_elite_cancel_at_period_end','20261223120000_leads','20261223150000_provider_subscriptions') AND finished_at IS NOT NULL AND rolled_back_at IS NULL) <> 8 THEN
    RAISE EXCEPTION 'Faltan migraciones anteriores a 20261224120000_multitenant; abortar';
  END IF;
END $guard$;

DO $apply$
DECLARE
  -- Registros vigentes (los revertidos con `migrate resolve --rolled-back` no cuentan).
  active integer := (SELECT count(*) FROM loyvanta."_prisma_migrations"
                     WHERE migration_name = '20261224120000_multitenant' AND rolled_back_at IS NULL);
  -- Aplicada de verdad: terminó, no se revirtió y es este mismo archivo (mismo checksum).
  applied boolean := EXISTS (SELECT 1 FROM loyvanta."_prisma_migrations"
                             WHERE migration_name = '20261224120000_multitenant' AND rolled_back_at IS NULL
                               AND finished_at IS NOT NULL AND checksum = '9f62560aee6abb0ddcdf83ab90dcdc5597a9e7c606b993c7e8027384e8816502');
BEGIN
  IF active = 1 AND applied AND to_regclass('loyvanta."SuperAdmin"') IS NOT NULL AND to_regclass('loyvanta."SuperAdminAuditLog"') IS NOT NULL THEN
    RAISE NOTICE 'La migración 20261224120000_multitenant ya estaba aplicada; solo se revisan permisos';
  ELSIF active = 0 AND to_regclass('loyvanta."SuperAdmin"') IS NULL AND to_regclass('loyvanta."SuperAdminAuditLog"') IS NULL THEN
    EXECUTE $migration$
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

$migration$;
    INSERT INTO loyvanta."_prisma_migrations" (id, checksum, finished_at, migration_name, started_at, applied_steps_count)
    VALUES (gen_random_uuid()::text, '9f62560aee6abb0ddcdf83ab90dcdc5597a9e7c606b993c7e8027384e8816502', now(), '20261224120000_multitenant', now(), 1);
  ELSE
    RAISE EXCEPTION 'Estado intermedio de 20261224120000_multitenant (registro sin terminar, con otro checksum, repetido o tablas a medias); abortar';
  END IF;
END $apply$;

GRANT SELECT, UPDATE ON loyvanta."SuperAdmin" TO loyvanta_runtime;

ALTER TABLE loyvanta."SuperAdmin" ENABLE ROW LEVEL SECURITY;

DO $policy$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'loyvanta' AND tablename = 'SuperAdmin' AND policyname = 'loyvanta_runtime_access') THEN
    CREATE POLICY loyvanta_runtime_access ON loyvanta."SuperAdmin" FOR ALL TO loyvanta_runtime USING (true) WITH CHECK (true);
  END IF;
END $policy$;

GRANT INSERT ON loyvanta."SuperAdminAuditLog" TO loyvanta_runtime;

ALTER TABLE loyvanta."SuperAdminAuditLog" ENABLE ROW LEVEL SECURITY;

DO $policy$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'loyvanta' AND tablename = 'SuperAdminAuditLog' AND policyname = 'loyvanta_runtime_access') THEN
    CREATE POLICY loyvanta_runtime_access ON loyvanta."SuperAdminAuditLog" FOR ALL TO loyvanta_runtime USING (true) WITH CHECK (true);
  END IF;
END $policy$;

-- Guarda de SuperAdmin (ver GUARD_BODY en dedicated-setup.py).
CREATE SCHEMA IF NOT EXISTS loyvanta_guard;
REVOKE ALL ON SCHEMA loyvanta_guard FROM PUBLIC;
CREATE OR REPLACE FUNCTION loyvanta_guard.superadmin_update_guard() RETURNS trigger
  LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog
  AS $guardfn$
BEGIN
  IF current_user = (SELECT pg_get_userbyid(c.relowner) FROM pg_class c WHERE c.oid = TG_RELID)
     OR coalesce((SELECT r.rolsuper FROM pg_roles r WHERE r.rolname = current_user), false) THEN
    RETURN NEW;
  END IF;
  IF NEW."id" IS DISTINCT FROM OLD."id" OR NEW."email" IS DISTINCT FROM OLD."email"
     OR NEW."name" IS DISTINCT FROM OLD."name" OR NEW."createdAt" IS DISTINCT FROM OLD."createdAt" THEN
    RAISE EXCEPTION 'La API no puede cambiar la identidad de un superadministrador'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF OLD."totpEnabledAt" IS NOT NULL AND OLD."totpSecret" IS NOT NULL
     AND (NEW."totpEnabledAt" IS DISTINCT FROM OLD."totpEnabledAt" OR NEW."totpSecret" IS DISTINCT FROM OLD."totpSecret") THEN
    RAISE EXCEPTION 'La API no puede quitar ni cambiar un segundo factor activo'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NOT OLD."mustChangePassword" AND NEW."mustChangePassword" THEN
    RAISE EXCEPTION 'La API no puede volver a exigir el cambio de contraseña de un superadministrador'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END
$guardfn$;
REVOKE ALL ON FUNCTION loyvanta_guard.superadmin_update_guard() FROM PUBLIC;
DROP TRIGGER IF EXISTS loyvanta_superadmin_guard ON loyvanta."SuperAdmin";
CREATE TRIGGER loyvanta_superadmin_guard BEFORE UPDATE ON loyvanta."SuperAdmin"
  FOR EACH ROW EXECUTE FUNCTION loyvanta_guard.superadmin_update_guard();

DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON loyvanta."SuperAdmin" FROM anon, authenticated;
    REVOKE ALL ON loyvanta."SuperAdminAuditLog" FROM anon, authenticated;
  END IF;
END $$;

-- Verificación: aborta y revierte todo si algo no quedó como se espera.
DO $$
DECLARE
  rt oid := to_regrole('loyvanta_runtime');
  api oid := to_regrole('loyvanta_api');
  pub text;
BEGIN
  IF rt IS NULL OR api IS NULL THEN RAISE EXCEPTION 'Faltan los roles loyvanta_runtime o loyvanta_api'; END IF;
  IF has_table_privilege('loyvanta_runtime', 'loyvanta."Admin"', 'SELECT') IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'Permiso % inesperado en Admin', 'SELECT'; END IF;
  IF has_table_privilege('loyvanta_runtime', 'loyvanta."Admin"', 'INSERT') IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'Permiso % inesperado en Admin', 'INSERT'; END IF;
  IF has_table_privilege('loyvanta_runtime', 'loyvanta."Admin"', 'UPDATE') IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'Permiso % inesperado en Admin', 'UPDATE'; END IF;
  IF has_table_privilege('loyvanta_runtime', 'loyvanta."Admin"', 'DELETE') IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'Permiso % inesperado en Admin', 'DELETE'; END IF;
  IF has_table_privilege('loyvanta_runtime', 'loyvanta."Admin"', 'TRUNCATE') IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'Permiso % inesperado en Admin', 'TRUNCATE'; END IF;
  IF has_table_privilege('loyvanta_runtime', 'loyvanta."Admin"', 'REFERENCES') IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'Permiso % inesperado en Admin', 'REFERENCES'; END IF;
  IF has_table_privilege('loyvanta_runtime', 'loyvanta."Admin"', 'TRIGGER') IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'Permiso % inesperado en Admin', 'TRIGGER'; END IF;
  IF has_table_privilege('loyvanta_runtime', 'loyvanta."AssistantRun"', 'SELECT') IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'Permiso % inesperado en AssistantRun', 'SELECT'; END IF;
  IF has_table_privilege('loyvanta_runtime', 'loyvanta."AssistantRun"', 'INSERT') IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'Permiso % inesperado en AssistantRun', 'INSERT'; END IF;
  IF has_table_privilege('loyvanta_runtime', 'loyvanta."AssistantRun"', 'UPDATE') IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'Permiso % inesperado en AssistantRun', 'UPDATE'; END IF;
  IF has_table_privilege('loyvanta_runtime', 'loyvanta."AssistantRun"', 'DELETE') IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'Permiso % inesperado en AssistantRun', 'DELETE'; END IF;
  IF has_table_privilege('loyvanta_runtime', 'loyvanta."AssistantRun"', 'TRUNCATE') IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'Permiso % inesperado en AssistantRun', 'TRUNCATE'; END IF;
  IF has_table_privilege('loyvanta_runtime', 'loyvanta."AssistantRun"', 'REFERENCES') IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'Permiso % inesperado en AssistantRun', 'REFERENCES'; END IF;
  IF has_table_privilege('loyvanta_runtime', 'loyvanta."AssistantRun"', 'TRIGGER') IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'Permiso % inesperado en AssistantRun', 'TRIGGER'; END IF;
  IF has_table_privilege('loyvanta_runtime', 'loyvanta."Coupon"', 'SELECT') IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'Permiso % inesperado en Coupon', 'SELECT'; END IF;
  IF has_table_privilege('loyvanta_runtime', 'loyvanta."Coupon"', 'INSERT') IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'Permiso % inesperado en Coupon', 'INSERT'; END IF;
  IF has_table_privilege('loyvanta_runtime', 'loyvanta."Coupon"', 'UPDATE') IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'Permiso % inesperado en Coupon', 'UPDATE'; END IF;
  IF has_table_privilege('loyvanta_runtime', 'loyvanta."Coupon"', 'DELETE') IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'Permiso % inesperado en Coupon', 'DELETE'; END IF;
  IF has_table_privilege('loyvanta_runtime', 'loyvanta."Coupon"', 'TRUNCATE') IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'Permiso % inesperado en Coupon', 'TRUNCATE'; END IF;
  IF has_table_privilege('loyvanta_runtime', 'loyvanta."Coupon"', 'REFERENCES') IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'Permiso % inesperado en Coupon', 'REFERENCES'; END IF;
  IF has_table_privilege('loyvanta_runtime', 'loyvanta."Coupon"', 'TRIGGER') IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'Permiso % inesperado en Coupon', 'TRIGGER'; END IF;
  IF has_table_privilege('loyvanta_runtime', 'loyvanta."Plaza"', 'SELECT') IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'Permiso % inesperado en Plaza', 'SELECT'; END IF;
  IF has_table_privilege('loyvanta_runtime', 'loyvanta."Plaza"', 'INSERT') IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'Permiso % inesperado en Plaza', 'INSERT'; END IF;
  IF has_table_privilege('loyvanta_runtime', 'loyvanta."Plaza"', 'UPDATE') IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'Permiso % inesperado en Plaza', 'UPDATE'; END IF;
  IF has_table_privilege('loyvanta_runtime', 'loyvanta."Plaza"', 'DELETE') IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'Permiso % inesperado en Plaza', 'DELETE'; END IF;
  IF has_table_privilege('loyvanta_runtime', 'loyvanta."Plaza"', 'TRUNCATE') IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'Permiso % inesperado en Plaza', 'TRUNCATE'; END IF;
  IF has_table_privilege('loyvanta_runtime', 'loyvanta."Plaza"', 'REFERENCES') IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'Permiso % inesperado en Plaza', 'REFERENCES'; END IF;
  IF has_table_privilege('loyvanta_runtime', 'loyvanta."Plaza"', 'TRIGGER') IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'Permiso % inesperado en Plaza', 'TRIGGER'; END IF;
  IF has_table_privilege('loyvanta_runtime', 'loyvanta."PointsTransaction"', 'SELECT') IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'Permiso % inesperado en PointsTransaction', 'SELECT'; END IF;
  IF has_table_privilege('loyvanta_runtime', 'loyvanta."PointsTransaction"', 'INSERT') IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'Permiso % inesperado en PointsTransaction', 'INSERT'; END IF;
  IF has_table_privilege('loyvanta_runtime', 'loyvanta."PointsTransaction"', 'UPDATE') IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'Permiso % inesperado en PointsTransaction', 'UPDATE'; END IF;
  IF has_table_privilege('loyvanta_runtime', 'loyvanta."PointsTransaction"', 'DELETE') IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'Permiso % inesperado en PointsTransaction', 'DELETE'; END IF;
  IF has_table_privilege('loyvanta_runtime', 'loyvanta."PointsTransaction"', 'TRUNCATE') IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'Permiso % inesperado en PointsTransaction', 'TRUNCATE'; END IF;
  IF has_table_privilege('loyvanta_runtime', 'loyvanta."PointsTransaction"', 'REFERENCES') IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'Permiso % inesperado en PointsTransaction', 'REFERENCES'; END IF;
  IF has_table_privilege('loyvanta_runtime', 'loyvanta."PointsTransaction"', 'TRIGGER') IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'Permiso % inesperado en PointsTransaction', 'TRIGGER'; END IF;
  IF has_table_privilege('loyvanta_runtime', 'loyvanta."Promotion"', 'SELECT') IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'Permiso % inesperado en Promotion', 'SELECT'; END IF;
  IF has_table_privilege('loyvanta_runtime', 'loyvanta."Promotion"', 'INSERT') IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'Permiso % inesperado en Promotion', 'INSERT'; END IF;
  IF has_table_privilege('loyvanta_runtime', 'loyvanta."Promotion"', 'UPDATE') IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'Permiso % inesperado en Promotion', 'UPDATE'; END IF;
  IF has_table_privilege('loyvanta_runtime', 'loyvanta."Promotion"', 'DELETE') IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'Permiso % inesperado en Promotion', 'DELETE'; END IF;
  IF has_table_privilege('loyvanta_runtime', 'loyvanta."Promotion"', 'TRUNCATE') IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'Permiso % inesperado en Promotion', 'TRUNCATE'; END IF;
  IF has_table_privilege('loyvanta_runtime', 'loyvanta."Promotion"', 'REFERENCES') IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'Permiso % inesperado en Promotion', 'REFERENCES'; END IF;
  IF has_table_privilege('loyvanta_runtime', 'loyvanta."Promotion"', 'TRIGGER') IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'Permiso % inesperado en Promotion', 'TRIGGER'; END IF;
  IF has_table_privilege('loyvanta_runtime', 'loyvanta."PromotionRedemption"', 'SELECT') IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'Permiso % inesperado en PromotionRedemption', 'SELECT'; END IF;
  IF has_table_privilege('loyvanta_runtime', 'loyvanta."PromotionRedemption"', 'INSERT') IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'Permiso % inesperado en PromotionRedemption', 'INSERT'; END IF;
  IF has_table_privilege('loyvanta_runtime', 'loyvanta."PromotionRedemption"', 'UPDATE') IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'Permiso % inesperado en PromotionRedemption', 'UPDATE'; END IF;
  IF has_table_privilege('loyvanta_runtime', 'loyvanta."PromotionRedemption"', 'DELETE') IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'Permiso % inesperado en PromotionRedemption', 'DELETE'; END IF;
  IF has_table_privilege('loyvanta_runtime', 'loyvanta."PromotionRedemption"', 'TRUNCATE') IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'Permiso % inesperado en PromotionRedemption', 'TRUNCATE'; END IF;
  IF has_table_privilege('loyvanta_runtime', 'loyvanta."PromotionRedemption"', 'REFERENCES') IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'Permiso % inesperado en PromotionRedemption', 'REFERENCES'; END IF;
  IF has_table_privilege('loyvanta_runtime', 'loyvanta."PromotionRedemption"', 'TRIGGER') IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'Permiso % inesperado en PromotionRedemption', 'TRIGGER'; END IF;
  IF has_table_privilege('loyvanta_runtime', 'loyvanta."Retailer"', 'SELECT') IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'Permiso % inesperado en Retailer', 'SELECT'; END IF;
  IF has_table_privilege('loyvanta_runtime', 'loyvanta."Retailer"', 'INSERT') IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'Permiso % inesperado en Retailer', 'INSERT'; END IF;
  IF has_table_privilege('loyvanta_runtime', 'loyvanta."Retailer"', 'UPDATE') IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'Permiso % inesperado en Retailer', 'UPDATE'; END IF;
  IF has_table_privilege('loyvanta_runtime', 'loyvanta."Retailer"', 'DELETE') IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'Permiso % inesperado en Retailer', 'DELETE'; END IF;
  IF has_table_privilege('loyvanta_runtime', 'loyvanta."Retailer"', 'TRUNCATE') IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'Permiso % inesperado en Retailer', 'TRUNCATE'; END IF;
  IF has_table_privilege('loyvanta_runtime', 'loyvanta."Retailer"', 'REFERENCES') IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'Permiso % inesperado en Retailer', 'REFERENCES'; END IF;
  IF has_table_privilege('loyvanta_runtime', 'loyvanta."Retailer"', 'TRIGGER') IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'Permiso % inesperado en Retailer', 'TRIGGER'; END IF;
  IF has_table_privilege('loyvanta_runtime', 'loyvanta."Store"', 'SELECT') IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'Permiso % inesperado en Store', 'SELECT'; END IF;
  IF has_table_privilege('loyvanta_runtime', 'loyvanta."Store"', 'INSERT') IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'Permiso % inesperado en Store', 'INSERT'; END IF;
  IF has_table_privilege('loyvanta_runtime', 'loyvanta."Store"', 'UPDATE') IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'Permiso % inesperado en Store', 'UPDATE'; END IF;
  IF has_table_privilege('loyvanta_runtime', 'loyvanta."Store"', 'DELETE') IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'Permiso % inesperado en Store', 'DELETE'; END IF;
  IF has_table_privilege('loyvanta_runtime', 'loyvanta."Store"', 'TRUNCATE') IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'Permiso % inesperado en Store', 'TRUNCATE'; END IF;
  IF has_table_privilege('loyvanta_runtime', 'loyvanta."Store"', 'REFERENCES') IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'Permiso % inesperado en Store', 'REFERENCES'; END IF;
  IF has_table_privilege('loyvanta_runtime', 'loyvanta."Store"', 'TRIGGER') IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'Permiso % inesperado en Store', 'TRIGGER'; END IF;
  IF has_table_privilege('loyvanta_runtime', 'loyvanta."User"', 'SELECT') IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'Permiso % inesperado en User', 'SELECT'; END IF;
  IF has_table_privilege('loyvanta_runtime', 'loyvanta."User"', 'INSERT') IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'Permiso % inesperado en User', 'INSERT'; END IF;
  IF has_table_privilege('loyvanta_runtime', 'loyvanta."User"', 'UPDATE') IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'Permiso % inesperado en User', 'UPDATE'; END IF;
  IF has_table_privilege('loyvanta_runtime', 'loyvanta."User"', 'DELETE') IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'Permiso % inesperado en User', 'DELETE'; END IF;
  IF has_table_privilege('loyvanta_runtime', 'loyvanta."User"', 'TRUNCATE') IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'Permiso % inesperado en User', 'TRUNCATE'; END IF;
  IF has_table_privilege('loyvanta_runtime', 'loyvanta."User"', 'REFERENCES') IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'Permiso % inesperado en User', 'REFERENCES'; END IF;
  IF has_table_privilege('loyvanta_runtime', 'loyvanta."User"', 'TRIGGER') IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'Permiso % inesperado en User', 'TRIGGER'; END IF;
  IF has_table_privilege('loyvanta_runtime', 'loyvanta."UserCoupon"', 'SELECT') IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'Permiso % inesperado en UserCoupon', 'SELECT'; END IF;
  IF has_table_privilege('loyvanta_runtime', 'loyvanta."UserCoupon"', 'INSERT') IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'Permiso % inesperado en UserCoupon', 'INSERT'; END IF;
  IF has_table_privilege('loyvanta_runtime', 'loyvanta."UserCoupon"', 'UPDATE') IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'Permiso % inesperado en UserCoupon', 'UPDATE'; END IF;
  IF has_table_privilege('loyvanta_runtime', 'loyvanta."UserCoupon"', 'DELETE') IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'Permiso % inesperado en UserCoupon', 'DELETE'; END IF;
  IF has_table_privilege('loyvanta_runtime', 'loyvanta."UserCoupon"', 'TRUNCATE') IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'Permiso % inesperado en UserCoupon', 'TRUNCATE'; END IF;
  IF has_table_privilege('loyvanta_runtime', 'loyvanta."UserCoupon"', 'REFERENCES') IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'Permiso % inesperado en UserCoupon', 'REFERENCES'; END IF;
  IF has_table_privilege('loyvanta_runtime', 'loyvanta."UserCoupon"', 'TRIGGER') IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'Permiso % inesperado en UserCoupon', 'TRIGGER'; END IF;
  IF has_table_privilege('loyvanta_runtime', 'loyvanta."FraudAlert"', 'SELECT') IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'Permiso % inesperado en FraudAlert', 'SELECT'; END IF;
  IF has_table_privilege('loyvanta_runtime', 'loyvanta."FraudAlert"', 'INSERT') IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'Permiso % inesperado en FraudAlert', 'INSERT'; END IF;
  IF has_table_privilege('loyvanta_runtime', 'loyvanta."FraudAlert"', 'UPDATE') IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'Permiso % inesperado en FraudAlert', 'UPDATE'; END IF;
  IF has_table_privilege('loyvanta_runtime', 'loyvanta."FraudAlert"', 'DELETE') IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'Permiso % inesperado en FraudAlert', 'DELETE'; END IF;
  IF has_table_privilege('loyvanta_runtime', 'loyvanta."FraudAlert"', 'TRUNCATE') IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'Permiso % inesperado en FraudAlert', 'TRUNCATE'; END IF;
  IF has_table_privilege('loyvanta_runtime', 'loyvanta."FraudAlert"', 'REFERENCES') IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'Permiso % inesperado en FraudAlert', 'REFERENCES'; END IF;
  IF has_table_privilege('loyvanta_runtime', 'loyvanta."FraudAlert"', 'TRIGGER') IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'Permiso % inesperado en FraudAlert', 'TRIGGER'; END IF;
  IF has_table_privilege('loyvanta_runtime', 'loyvanta."FraudAlertEvent"', 'SELECT') IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'Permiso % inesperado en FraudAlertEvent', 'SELECT'; END IF;
  IF has_table_privilege('loyvanta_runtime', 'loyvanta."FraudAlertEvent"', 'INSERT') IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'Permiso % inesperado en FraudAlertEvent', 'INSERT'; END IF;
  IF has_table_privilege('loyvanta_runtime', 'loyvanta."FraudAlertEvent"', 'UPDATE') IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'Permiso % inesperado en FraudAlertEvent', 'UPDATE'; END IF;
  IF has_table_privilege('loyvanta_runtime', 'loyvanta."FraudAlertEvent"', 'DELETE') IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'Permiso % inesperado en FraudAlertEvent', 'DELETE'; END IF;
  IF has_table_privilege('loyvanta_runtime', 'loyvanta."FraudAlertEvent"', 'TRUNCATE') IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'Permiso % inesperado en FraudAlertEvent', 'TRUNCATE'; END IF;
  IF has_table_privilege('loyvanta_runtime', 'loyvanta."FraudAlertEvent"', 'REFERENCES') IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'Permiso % inesperado en FraudAlertEvent', 'REFERENCES'; END IF;
  IF has_table_privilege('loyvanta_runtime', 'loyvanta."FraudAlertEvent"', 'TRIGGER') IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'Permiso % inesperado en FraudAlertEvent', 'TRIGGER'; END IF;
  IF has_table_privilege('loyvanta_runtime', 'loyvanta."Lead"', 'SELECT') IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'Permiso % inesperado en Lead', 'SELECT'; END IF;
  IF has_table_privilege('loyvanta_runtime', 'loyvanta."Lead"', 'INSERT') IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'Permiso % inesperado en Lead', 'INSERT'; END IF;
  IF has_table_privilege('loyvanta_runtime', 'loyvanta."Lead"', 'UPDATE') IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'Permiso % inesperado en Lead', 'UPDATE'; END IF;
  IF has_table_privilege('loyvanta_runtime', 'loyvanta."Lead"', 'DELETE') IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'Permiso % inesperado en Lead', 'DELETE'; END IF;
  IF has_table_privilege('loyvanta_runtime', 'loyvanta."Lead"', 'TRUNCATE') IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'Permiso % inesperado en Lead', 'TRUNCATE'; END IF;
  IF has_table_privilege('loyvanta_runtime', 'loyvanta."Lead"', 'REFERENCES') IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'Permiso % inesperado en Lead', 'REFERENCES'; END IF;
  IF has_table_privilege('loyvanta_runtime', 'loyvanta."Lead"', 'TRIGGER') IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'Permiso % inesperado en Lead', 'TRIGGER'; END IF;
  IF has_table_privilege('loyvanta_runtime', 'loyvanta."Subscription"', 'SELECT') IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'Permiso % inesperado en Subscription', 'SELECT'; END IF;
  IF has_table_privilege('loyvanta_runtime', 'loyvanta."Subscription"', 'INSERT') IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'Permiso % inesperado en Subscription', 'INSERT'; END IF;
  IF has_table_privilege('loyvanta_runtime', 'loyvanta."Subscription"', 'UPDATE') IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'Permiso % inesperado en Subscription', 'UPDATE'; END IF;
  IF has_table_privilege('loyvanta_runtime', 'loyvanta."Subscription"', 'DELETE') IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'Permiso % inesperado en Subscription', 'DELETE'; END IF;
  IF has_table_privilege('loyvanta_runtime', 'loyvanta."Subscription"', 'TRUNCATE') IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'Permiso % inesperado en Subscription', 'TRUNCATE'; END IF;
  IF has_table_privilege('loyvanta_runtime', 'loyvanta."Subscription"', 'REFERENCES') IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'Permiso % inesperado en Subscription', 'REFERENCES'; END IF;
  IF has_table_privilege('loyvanta_runtime', 'loyvanta."Subscription"', 'TRIGGER') IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'Permiso % inesperado en Subscription', 'TRIGGER'; END IF;
  IF has_table_privilege('loyvanta_runtime', 'loyvanta."SuperAdmin"', 'SELECT') IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'Permiso % inesperado en SuperAdmin', 'SELECT'; END IF;
  IF has_table_privilege('loyvanta_runtime', 'loyvanta."SuperAdmin"', 'INSERT') IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'Permiso % inesperado en SuperAdmin', 'INSERT'; END IF;
  IF has_table_privilege('loyvanta_runtime', 'loyvanta."SuperAdmin"', 'UPDATE') IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'Permiso % inesperado en SuperAdmin', 'UPDATE'; END IF;
  IF has_table_privilege('loyvanta_runtime', 'loyvanta."SuperAdmin"', 'DELETE') IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'Permiso % inesperado en SuperAdmin', 'DELETE'; END IF;
  IF has_table_privilege('loyvanta_runtime', 'loyvanta."SuperAdmin"', 'TRUNCATE') IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'Permiso % inesperado en SuperAdmin', 'TRUNCATE'; END IF;
  IF has_table_privilege('loyvanta_runtime', 'loyvanta."SuperAdmin"', 'REFERENCES') IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'Permiso % inesperado en SuperAdmin', 'REFERENCES'; END IF;
  IF has_table_privilege('loyvanta_runtime', 'loyvanta."SuperAdmin"', 'TRIGGER') IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'Permiso % inesperado en SuperAdmin', 'TRIGGER'; END IF;
  IF has_table_privilege('loyvanta_runtime', 'loyvanta."SuperAdminAuditLog"', 'SELECT') IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'Permiso % inesperado en SuperAdminAuditLog', 'SELECT'; END IF;
  IF has_table_privilege('loyvanta_runtime', 'loyvanta."SuperAdminAuditLog"', 'INSERT') IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'Permiso % inesperado en SuperAdminAuditLog', 'INSERT'; END IF;
  IF has_table_privilege('loyvanta_runtime', 'loyvanta."SuperAdminAuditLog"', 'UPDATE') IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'Permiso % inesperado en SuperAdminAuditLog', 'UPDATE'; END IF;
  IF has_table_privilege('loyvanta_runtime', 'loyvanta."SuperAdminAuditLog"', 'DELETE') IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'Permiso % inesperado en SuperAdminAuditLog', 'DELETE'; END IF;
  IF has_table_privilege('loyvanta_runtime', 'loyvanta."SuperAdminAuditLog"', 'TRUNCATE') IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'Permiso % inesperado en SuperAdminAuditLog', 'TRUNCATE'; END IF;
  IF has_table_privilege('loyvanta_runtime', 'loyvanta."SuperAdminAuditLog"', 'REFERENCES') IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'Permiso % inesperado en SuperAdminAuditLog', 'REFERENCES'; END IF;
  IF has_table_privilege('loyvanta_runtime', 'loyvanta."SuperAdminAuditLog"', 'TRIGGER') IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'Permiso % inesperado en SuperAdminAuditLog', 'TRIGGER'; END IF;
  -- Guarda de SuperAdmin: un solo disparador en loyvanta, con la función esperada.
  IF to_regnamespace('loyvanta_guard') IS NULL THEN
    RAISE EXCEPTION 'Falta el esquema loyvanta_guard'; END IF;
  IF EXISTS (SELECT 1 FROM pg_namespace n, aclexplode(coalesce(n.nspacl, acldefault('n', n.nspowner))) a
             WHERE n.nspname = 'loyvanta_guard' AND a.grantee <> n.nspowner) THEN
    RAISE EXCEPTION 'El esquema loyvanta_guard solo debe ser accesible para su dueño'; END IF;
  IF EXISTS (SELECT 1 FROM pg_class c WHERE c.relnamespace = 'loyvanta_guard'::regnamespace)
     OR (SELECT count(*) FROM pg_proc p WHERE p.pronamespace = 'loyvanta_guard'::regnamespace) <> 1
     OR NOT EXISTS (SELECT 1 FROM pg_proc p WHERE p.pronamespace = 'loyvanta_guard'::regnamespace
                    AND p.proname = 'superadmin_update_guard' AND NOT p.prosecdef AND md5(p.prosrc) = '88949b1697f8bf1b4ae31b7e09d46523'
                    AND p.proconfig = ARRAY['search_path=pg_catalog']
                    AND NOT has_function_privilege(rt, p.oid, 'EXECUTE')) THEN
    RAISE EXCEPTION 'La función de la guarda de SuperAdmin no es la esperada'; END IF;
  IF (SELECT count(*) FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid
      WHERE c.relnamespace = 'loyvanta'::regnamespace AND NOT t.tgisinternal) <> 1
     OR NOT EXISTS (SELECT 1 FROM pg_trigger t
                    WHERE t.tgrelid = 'loyvanta."SuperAdmin"'::regclass AND t.tgname = 'loyvanta_superadmin_guard'
                      AND t.tgenabled = 'O' AND t.tgtype = 19
                      AND t.tgfoid = 'loyvanta_guard.superadmin_update_guard()'::regprocedure) THEN
    RAISE EXCEPTION 'El disparador de la guarda de SuperAdmin no es el esperado'; END IF;
  -- _prisma_migrations: el runtime nunca escribe ni tiene permisos de tabla completa; solo
  -- puede leer migration_name, finished_at y rolled_back_at (para /ready) con una política FOR SELECT.
  IF has_any_column_privilege(rt, 'loyvanta."_prisma_migrations"'::regclass, 'INSERT,UPDATE,REFERENCES')
     OR has_table_privilege(rt, 'loyvanta."_prisma_migrations"'::regclass, 'SELECT') OR has_table_privilege(rt, 'loyvanta."_prisma_migrations"'::regclass, 'DELETE')
     OR has_table_privilege(rt, 'loyvanta."_prisma_migrations"'::regclass, 'TRUNCATE') OR has_table_privilege(rt, 'loyvanta."_prisma_migrations"'::regclass, 'TRIGGER') THEN
    RAISE EXCEPTION 'El runtime no debe escribir en _prisma_migrations ni leer la tabla completa'; END IF;
  IF (SELECT coalesce(array_agg(a.attname::text ORDER BY a.attname::text), '{}') FROM pg_attribute a
       WHERE a.attrelid = 'loyvanta."_prisma_migrations"'::regclass AND a.attnum > 0 AND NOT a.attisdropped
         AND has_column_privilege(rt, a.attrelid, a.attnum, 'SELECT')) = ARRAY['finished_at','migration_name','rolled_back_at']::text[] THEN
    IF (SELECT count(*) FROM pg_policies WHERE schemaname = 'loyvanta' AND tablename = '_prisma_migrations') <> 1 OR NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'loyvanta'
         AND tablename = '_prisma_migrations' AND policyname = 'loyvanta_runtime_read_migrations' AND permissive = 'PERMISSIVE'
         AND cmd = 'SELECT' AND roles = ARRAY['loyvanta_runtime']::name[] AND qual = 'true' AND with_check IS NULL) THEN
      RAISE EXCEPTION 'La política de lectura de _prisma_migrations no es la esperada'; END IF;
  ELSIF (SELECT coalesce(array_agg(a.attname::text ORDER BY a.attname::text), '{}') FROM pg_attribute a
       WHERE a.attrelid = 'loyvanta."_prisma_migrations"'::regclass AND a.attnum > 0 AND NOT a.attisdropped
         AND has_column_privilege(rt, a.attrelid, a.attnum, 'SELECT')) = '{}'::text[] THEN
    IF (SELECT count(*) FROM pg_policies WHERE schemaname = 'loyvanta' AND tablename = '_prisma_migrations') <> 0 THEN
      RAISE EXCEPTION 'Hay políticas en _prisma_migrations sin el permiso de lectura del runtime'; END IF;
  ELSE
    RAISE EXCEPTION 'El runtime solo puede leer migration_name, finished_at y rolled_back_at de _prisma_migrations'; END IF;
  -- Solo las tablas esperadas (más sus índices): sin vistas, secuencias ni funciones.
  IF (SELECT array_agg(c.relname::text ORDER BY c.relname::text) FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'loyvanta' AND c.relkind = 'r') IS DISTINCT FROM ARRAY['Admin','AssistantRun','Coupon','FraudAlert','FraudAlertEvent','Lead','Plaza','PointsTransaction','Promotion','PromotionRedemption','Retailer','Store','Subscription','SuperAdmin','SuperAdminAuditLog','User','UserCoupon','_prisma_migrations']::text[] THEN
    RAISE EXCEPTION 'El esquema loyvanta no contiene exactamente las tablas esperadas'; END IF;
  IF EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
             WHERE n.nspname = 'loyvanta' AND c.relkind NOT IN ('r', 'i')) THEN
    RAISE EXCEPTION 'Hay objetos inesperados (vistas, secuencias, etc.) en loyvanta'; END IF;
  IF EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'loyvanta') THEN
    RAISE EXCEPTION 'No se esperan funciones en loyvanta'; END IF;
  IF EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
             WHERE n.nspname = 'loyvanta' AND c.relkind = 'r' AND NOT c.relrowsecurity) THEN
    RAISE EXCEPTION 'Hay tablas sin RLS'; END IF;
  -- Las ACL de tablas y columnas solo pueden nombrar al dueño y a loyvanta_runtime.
  IF EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace,
                    aclexplode(coalesce(c.relacl, acldefault('r', c.relowner))) a
             WHERE n.nspname = 'loyvanta' AND a.grantee NOT IN (c.relowner, rt)) THEN
    RAISE EXCEPTION 'Hay permisos de tabla para roles no autorizados en loyvanta'; END IF;
  -- Permisos por columna: solo la lectura de _prisma_migrations por el runtime (ver MIGRATIONS_READ_COLUMNS).
  IF EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace JOIN pg_attribute att ON att.attrelid = c.oid
             WHERE n.nspname = 'loyvanta' AND att.attacl IS NOT NULL
               AND (c.relname <> '_prisma_migrations' OR att.attname::text NOT IN ('finished_at','migration_name','rolled_back_at')
                    OR EXISTS (SELECT 1 FROM aclexplode(att.attacl) a
                               WHERE a.grantee <> rt OR a.privilege_type <> 'SELECT' OR a.is_grantable))) THEN
    RAISE EXCEPTION 'No se esperan permisos por columna en loyvanta (salvo la lectura de _prisma_migrations)'; END IF;
  -- Políticas: exactamente una por tabla de la app, permisiva, FOR ALL, solo para el runtime, sin condiciones
  -- (las de _prisma_migrations se comprueban arriba).
  IF (SELECT count(*) FROM pg_policies WHERE schemaname = 'loyvanta' AND tablename <> '_prisma_migrations') <> 17
     OR EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'loyvanta' AND tablename <> '_prisma_migrations' AND (
          policyname <> 'loyvanta_runtime_access' OR permissive <> 'PERMISSIVE' OR cmd <> 'ALL'
          OR roles <> ARRAY['loyvanta_runtime']::name[] OR qual <> 'true' OR with_check <> 'true')) THEN
    RAISE EXCEPTION 'Las políticas RLS no son las esperadas'; END IF;
  -- Esquema: el runtime usa loyvanta sin crear objetos; PUBLIC, anon y authenticated no tienen nada en él.
  IF has_schema_privilege(rt, 'loyvanta', 'CREATE') OR NOT has_schema_privilege(rt, 'loyvanta', 'USAGE')
     OR has_schema_privilege(rt, 'public', 'CREATE') THEN
    RAISE EXCEPTION 'Permisos de esquema inesperados para el runtime'; END IF;
  FOREACH pub IN ARRAY ARRAY['PUBLIC', 'anon', 'authenticated'] LOOP
    IF (pub = 'PUBLIC' OR to_regrole(pub) IS NOT NULL) AND EXISTS (
         SELECT 1 FROM pg_namespace n, aclexplode(coalesce(n.nspacl, acldefault('n', n.nspowner))) a
         WHERE n.nspname = 'loyvanta' AND a.grantee = CASE WHEN pub = 'PUBLIC' THEN 0::oid ELSE to_regrole(pub)::oid END) THEN
      RAISE EXCEPTION 'El rol % tiene permisos en el esquema loyvanta', pub; END IF;
  END LOOP;
  -- Ninguna tabla fuera de loyvanta (salvo el catálogo del sistema) es accesible para el runtime.
  IF EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
             WHERE n.nspname NOT IN ('loyvanta', 'pg_catalog', 'information_schema') AND n.nspname NOT LIKE 'pg\_%'
               AND c.relkind IN ('r', 'v', 'm', 'p', 'f')
               AND has_schema_privilege(rt, n.oid, 'USAGE')
               AND (has_any_column_privilege(rt, c.oid, 'SELECT,INSERT,UPDATE,REFERENCES')
                    OR has_table_privilege(rt, c.oid, 'DELETE') OR has_table_privilege(rt, c.oid, 'TRUNCATE'))) THEN
    RAISE EXCEPTION 'El runtime tiene acceso a tablas fuera de loyvanta'; END IF;
  -- Ninguna función SECURITY DEFINER fuera del catálogo es ejecutable por el runtime.
  IF EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
             WHERE p.prosecdef AND n.nspname NOT IN ('pg_catalog', 'information_schema')
               AND has_schema_privilege(rt, n.oid, 'USAGE') AND has_function_privilege(rt, p.oid, 'EXECUTE')) THEN
    RAISE EXCEPTION 'El runtime puede ejecutar funciones SECURITY DEFINER'; END IF;
  -- Roles: runtime NOLOGIN sin atributos; api login limitado que solo hereda runtime.
  IF EXISTS (SELECT 1 FROM pg_roles WHERE oid = rt AND (rolcanlogin OR rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb OR rolreplication)) THEN
    RAISE EXCEPTION 'loyvanta_runtime debe ser NOLOGIN y sin atributos elevados'; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE oid = api AND rolcanlogin AND NOT rolsuper AND NOT rolbypassrls
                 AND NOT rolcreaterole AND NOT rolcreatedb AND NOT rolreplication AND rolconnlimit BETWEEN 1 AND 10) THEN
    RAISE EXCEPTION 'loyvanta_api debe ser un login limitado y sin atributos elevados'; END IF;
  IF EXISTS (SELECT 1 FROM pg_auth_members m WHERE m.member = rt) THEN
    RAISE EXCEPTION 'loyvanta_runtime no debe pertenecer a otros roles'; END IF;
  IF EXISTS (SELECT 1 FROM pg_auth_members m WHERE m.roleid = rt AND NOT (
               m.member = api OR (m.member = to_regrole('postgres') AND m.admin_option AND NOT m.inherit_option AND NOT m.set_option))) THEN
    RAISE EXCEPTION 'loyvanta_runtime solo puede concederse a loyvanta_api'; END IF;
  IF (SELECT array_agg(m.roleid) FROM pg_auth_members m WHERE m.member = api) IS DISTINCT FROM ARRAY[rt]
     OR NOT pg_has_role(api, rt, 'USAGE') THEN
    RAISE EXCEPTION 'loyvanta_api debe heredar solo loyvanta_runtime'; END IF;
  IF EXISTS (SELECT 1 FROM pg_auth_members m WHERE m.roleid = api AND NOT (
               m.member = to_regrole('postgres') AND m.admin_option AND NOT m.inherit_option AND NOT m.set_option)) THEN
    RAISE EXCEPTION 'loyvanta_api no debe concederse a otros roles'; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_db_role_setting s WHERE s.setrole = api AND s.setdatabase = 0
                 AND 'search_path=loyvanta' = ANY (s.setconfig))
     OR EXISTS (SELECT 1 FROM pg_db_role_setting s WHERE s.setrole = api AND s.setdatabase <> 0) THEN
    RAISE EXCEPTION 'loyvanta_api debe tener search_path=loyvanta y ningún ajuste por base'; END IF;
  -- Las funciones que cree postgres no se conceden a PUBLIC por defecto.
  IF to_regrole('postgres') IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM pg_default_acl d WHERE d.defaclrole = to_regrole('postgres') AND d.defaclnamespace = 0 AND d.defaclobjtype = 'f'
         AND NOT EXISTS (SELECT 1 FROM aclexplode(d.defaclacl) a WHERE a.grantee = 0)) THEN
    RAISE EXCEPTION 'Falta revocar EXECUTE por defecto a PUBLIC en funciones de postgres'; END IF;
END $$;

COMMIT;
