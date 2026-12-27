-- Migración incremental 20261231000000_campaigns para el proyecto Supabase dedicado de Loyvanta.
-- Generado con: python3 infra/supabase/dedicated-setup.py --incremental 20261231000000_campaigns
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
      WHERE migration_name IN ('20261110024725_init','20261110025254_assistant_runs','20261222203910_points_multiplier','20261222230000_fraud_alerts','20261223010000_fraud_alert_events','20261223020000_elite_cancel_at_period_end','20261223120000_leads','20261223150000_provider_subscriptions','20261224120000_multitenant','20261226000000_business_subscriptions','20261227000000_business_invoicing','20261228000000_renewal_notices','20261229000000_coupon_codes','20261230000000_member_notice') AND finished_at IS NOT NULL AND rolled_back_at IS NULL) <> 14 THEN
    RAISE EXCEPTION 'Faltan migraciones anteriores a 20261231000000_campaigns; abortar';
  END IF;
END $guard$;

DO $apply$
DECLARE
  -- Registros vigentes (los revertidos con `migrate resolve --rolled-back` no cuentan).
  active integer := (SELECT count(*) FROM loyvanta."_prisma_migrations"
                     WHERE migration_name = '20261231000000_campaigns' AND rolled_back_at IS NULL);
  -- Aplicada de verdad: terminó, no se revirtió y es este mismo archivo (mismo checksum).
  applied boolean := EXISTS (SELECT 1 FROM loyvanta."_prisma_migrations"
                             WHERE migration_name = '20261231000000_campaigns' AND rolled_back_at IS NULL
                               AND finished_at IS NOT NULL AND checksum = 'c6ca32bf4c0b434f2114ba3a4a3e0073ad7de26676e5d6a28f409fc826a58e59');
BEGIN
  IF active = 1 AND applied AND to_regclass('loyvanta."PlazaCampaign"') IS NOT NULL AND to_regclass('loyvanta."CampaignInvitation"') IS NOT NULL THEN
    RAISE NOTICE 'La migración 20261231000000_campaigns ya estaba aplicada; solo se revisan permisos';
  ELSIF active = 0 AND to_regclass('loyvanta."PlazaCampaign"') IS NULL AND to_regclass('loyvanta."CampaignInvitation"') IS NULL THEN
    EXECUTE $migration$
-- Campañas: fechas, límite de cupones, tipo de beneficio, nivel y borradores en las promociones de
-- los locatarios, y campañas de la plaza a las que cada locatario se suma con una promoción suya.

ALTER TABLE "Promotion"
    ADD COLUMN "type" TEXT NOT NULL DEFAULT 'PERK',
    ADD COLUMN "value" TEXT,
    ADD COLUMN "startsAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    ADD COLUMN "maxClaims" INTEGER,
    ADD COLUMN "claimed" INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN "minTier" TEXT,
    ADD COLUMN "draft" BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN "endedAt" TIMESTAMP(3);

-- Las promociones que ya existen empezaron al publicarse y conservan sus canjes.
UPDATE "Promotion" p SET
    "startsAt" = p."createdAt",
    "claimed" = (SELECT count(*) FROM "PromotionRedemption" r WHERE r."promotionId" = p."id");

ALTER TABLE "Promotion" ADD CONSTRAINT "Promotion_type_check" CHECK ("type" IN ('DISCOUNT', 'CASHBACK', 'PERK'));
ALTER TABLE "Promotion" ADD CONSTRAINT "Promotion_minTier_check" CHECK ("minTier" IS NULL OR "minTier" IN ('GOLD', 'PLATINUM'));
ALTER TABLE "Promotion" ADD CONSTRAINT "Promotion_claimed_check" CHECK ("claimed" >= 0 AND ("maxClaims" IS NULL OR ("maxClaims" > 0 AND "claimed" <= "maxClaims")));

CREATE UNIQUE INDEX "Promotion_id_storeId_plazaId_key" ON "Promotion"("id", "storeId", "plazaId");

CREATE TABLE "PlazaCampaign" (
    "id" TEXT NOT NULL,
    "plazaId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "request" TEXT NOT NULL,
    "startsAt" TIMESTAMP(3) NOT NULL,
    "endsAt" TIMESTAMP(3) NOT NULL,
    "respondBy" TIMESTAMP(3) NOT NULL,
    "draft" BOOLEAN NOT NULL DEFAULT false,
    "endedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PlazaCampaign_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "PlazaCampaign_dates_check" CHECK ("startsAt" < "endsAt" AND "respondBy" <= "endsAt")
);

CREATE UNIQUE INDEX "PlazaCampaign_id_plazaId_key" ON "PlazaCampaign"("id", "plazaId");
CREATE INDEX "PlazaCampaign_plazaId_idx" ON "PlazaCampaign"("plazaId");

ALTER TABLE "PlazaCampaign" ADD CONSTRAINT "PlazaCampaign_plazaId_fkey" FOREIGN KEY ("plazaId") REFERENCES "Plaza"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "CampaignInvitation" (
    "campaignId" TEXT NOT NULL,
    "storeId" TEXT NOT NULL,
    "plazaId" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'INVITED',
    "promotionId" TEXT,
    "previousPromotionIds" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "respondedAt" TIMESTAMP(3),
    "remindedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CampaignInvitation_pkey" PRIMARY KEY ("campaignId", "storeId"),
    CONSTRAINT "CampaignInvitation_status_check" CHECK ("status" IN ('INVITED', 'JOINED', 'DECLINED')),
    CONSTRAINT "CampaignInvitation_promotion_check" CHECK (("status" = 'JOINED') = ("promotionId" IS NOT NULL))
);

CREATE INDEX "CampaignInvitation_plazaId_idx" ON "CampaignInvitation"("plazaId");
CREATE INDEX "CampaignInvitation_storeId_idx" ON "CampaignInvitation"("storeId");
CREATE INDEX "CampaignInvitation_promotionId_idx" ON "CampaignInvitation"("promotionId");

ALTER TABLE "CampaignInvitation" ADD CONSTRAINT "CampaignInvitation_plazaId_fkey" FOREIGN KEY ("plazaId") REFERENCES "Plaza"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "CampaignInvitation" ADD CONSTRAINT "CampaignInvitation_campaignId_plazaId_fkey" FOREIGN KEY ("campaignId", "plazaId") REFERENCES "PlazaCampaign"("id", "plazaId") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "CampaignInvitation" ADD CONSTRAINT "CampaignInvitation_storeId_plazaId_fkey" FOREIGN KEY ("storeId", "plazaId") REFERENCES "Store"("id", "plazaId") ON DELETE RESTRICT ON UPDATE CASCADE;
-- La promoción con la que participa un local es siempre de ese mismo local.
ALTER TABLE "CampaignInvitation" ADD CONSTRAINT "CampaignInvitation_promotionId_storeId_plazaId_fkey" FOREIGN KEY ("promotionId", "storeId", "plazaId") REFERENCES "Promotion"("id", "storeId", "plazaId") ON DELETE RESTRICT ON UPDATE CASCADE;

$migration$;
    INSERT INTO loyvanta."_prisma_migrations" (id, checksum, finished_at, migration_name, started_at, applied_steps_count)
    VALUES (gen_random_uuid()::text, 'c6ca32bf4c0b434f2114ba3a4a3e0073ad7de26676e5d6a28f409fc826a58e59', now(), '20261231000000_campaigns', now(), 1);
  ELSE
    RAISE EXCEPTION 'Estado intermedio de 20261231000000_campaigns (registro sin terminar, con otro checksum, repetido o tablas a medias); abortar';
  END IF;
END $apply$;

GRANT SELECT, INSERT, UPDATE, DELETE ON loyvanta."PlazaCampaign" TO loyvanta_runtime;

ALTER TABLE loyvanta."PlazaCampaign" ENABLE ROW LEVEL SECURITY;

DO $policy$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'loyvanta' AND tablename = 'PlazaCampaign' AND policyname = 'loyvanta_runtime_access') THEN
    CREATE POLICY loyvanta_runtime_access ON loyvanta."PlazaCampaign" FOR ALL TO loyvanta_runtime USING (true) WITH CHECK (true);
  END IF;
END $policy$;

GRANT SELECT, INSERT, UPDATE, DELETE ON loyvanta."CampaignInvitation" TO loyvanta_runtime;

ALTER TABLE loyvanta."CampaignInvitation" ENABLE ROW LEVEL SECURITY;

DO $policy$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'loyvanta' AND tablename = 'CampaignInvitation' AND policyname = 'loyvanta_runtime_access') THEN
    CREATE POLICY loyvanta_runtime_access ON loyvanta."CampaignInvitation" FOR ALL TO loyvanta_runtime USING (true) WITH CHECK (true);
  END IF;
END $policy$;

DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON loyvanta."PlazaCampaign" FROM anon, authenticated;
    REVOKE ALL ON loyvanta."CampaignInvitation" FROM anon, authenticated;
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
  IF has_table_privilege('loyvanta_runtime', 'loyvanta."CampaignInvitation"', 'SELECT') IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'Permiso % inesperado en CampaignInvitation', 'SELECT'; END IF;
  IF has_table_privilege('loyvanta_runtime', 'loyvanta."CampaignInvitation"', 'INSERT') IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'Permiso % inesperado en CampaignInvitation', 'INSERT'; END IF;
  IF has_table_privilege('loyvanta_runtime', 'loyvanta."CampaignInvitation"', 'UPDATE') IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'Permiso % inesperado en CampaignInvitation', 'UPDATE'; END IF;
  IF has_table_privilege('loyvanta_runtime', 'loyvanta."CampaignInvitation"', 'DELETE') IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'Permiso % inesperado en CampaignInvitation', 'DELETE'; END IF;
  IF has_table_privilege('loyvanta_runtime', 'loyvanta."CampaignInvitation"', 'TRUNCATE') IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'Permiso % inesperado en CampaignInvitation', 'TRUNCATE'; END IF;
  IF has_table_privilege('loyvanta_runtime', 'loyvanta."CampaignInvitation"', 'REFERENCES') IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'Permiso % inesperado en CampaignInvitation', 'REFERENCES'; END IF;
  IF has_table_privilege('loyvanta_runtime', 'loyvanta."CampaignInvitation"', 'TRIGGER') IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'Permiso % inesperado en CampaignInvitation', 'TRIGGER'; END IF;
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
  IF has_table_privilege('loyvanta_runtime', 'loyvanta."PlazaCampaign"', 'SELECT') IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'Permiso % inesperado en PlazaCampaign', 'SELECT'; END IF;
  IF has_table_privilege('loyvanta_runtime', 'loyvanta."PlazaCampaign"', 'INSERT') IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'Permiso % inesperado en PlazaCampaign', 'INSERT'; END IF;
  IF has_table_privilege('loyvanta_runtime', 'loyvanta."PlazaCampaign"', 'UPDATE') IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'Permiso % inesperado en PlazaCampaign', 'UPDATE'; END IF;
  IF has_table_privilege('loyvanta_runtime', 'loyvanta."PlazaCampaign"', 'DELETE') IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'Permiso % inesperado en PlazaCampaign', 'DELETE'; END IF;
  IF has_table_privilege('loyvanta_runtime', 'loyvanta."PlazaCampaign"', 'TRUNCATE') IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'Permiso % inesperado en PlazaCampaign', 'TRUNCATE'; END IF;
  IF has_table_privilege('loyvanta_runtime', 'loyvanta."PlazaCampaign"', 'REFERENCES') IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'Permiso % inesperado en PlazaCampaign', 'REFERENCES'; END IF;
  IF has_table_privilege('loyvanta_runtime', 'loyvanta."PlazaCampaign"', 'TRIGGER') IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'Permiso % inesperado en PlazaCampaign', 'TRIGGER'; END IF;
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
  IF has_table_privilege('loyvanta_runtime', 'loyvanta."BusinessSubscription"', 'SELECT') IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'Permiso % inesperado en BusinessSubscription', 'SELECT'; END IF;
  IF has_table_privilege('loyvanta_runtime', 'loyvanta."BusinessSubscription"', 'INSERT') IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'Permiso % inesperado en BusinessSubscription', 'INSERT'; END IF;
  IF has_table_privilege('loyvanta_runtime', 'loyvanta."BusinessSubscription"', 'UPDATE') IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'Permiso % inesperado en BusinessSubscription', 'UPDATE'; END IF;
  IF has_table_privilege('loyvanta_runtime', 'loyvanta."BusinessSubscription"', 'DELETE') IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'Permiso % inesperado en BusinessSubscription', 'DELETE'; END IF;
  IF has_table_privilege('loyvanta_runtime', 'loyvanta."BusinessSubscription"', 'TRUNCATE') IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'Permiso % inesperado en BusinessSubscription', 'TRUNCATE'; END IF;
  IF has_table_privilege('loyvanta_runtime', 'loyvanta."BusinessSubscription"', 'REFERENCES') IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'Permiso % inesperado en BusinessSubscription', 'REFERENCES'; END IF;
  IF has_table_privilege('loyvanta_runtime', 'loyvanta."BusinessSubscription"', 'TRIGGER') IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'Permiso % inesperado en BusinessSubscription', 'TRIGGER'; END IF;
  IF has_table_privilege('loyvanta_runtime', 'loyvanta."BusinessTaxProfile"', 'SELECT') IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'Permiso % inesperado en BusinessTaxProfile', 'SELECT'; END IF;
  IF has_table_privilege('loyvanta_runtime', 'loyvanta."BusinessTaxProfile"', 'INSERT') IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'Permiso % inesperado en BusinessTaxProfile', 'INSERT'; END IF;
  IF has_table_privilege('loyvanta_runtime', 'loyvanta."BusinessTaxProfile"', 'UPDATE') IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'Permiso % inesperado en BusinessTaxProfile', 'UPDATE'; END IF;
  IF has_table_privilege('loyvanta_runtime', 'loyvanta."BusinessTaxProfile"', 'DELETE') IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'Permiso % inesperado en BusinessTaxProfile', 'DELETE'; END IF;
  IF has_table_privilege('loyvanta_runtime', 'loyvanta."BusinessTaxProfile"', 'TRUNCATE') IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'Permiso % inesperado en BusinessTaxProfile', 'TRUNCATE'; END IF;
  IF has_table_privilege('loyvanta_runtime', 'loyvanta."BusinessTaxProfile"', 'REFERENCES') IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'Permiso % inesperado en BusinessTaxProfile', 'REFERENCES'; END IF;
  IF has_table_privilege('loyvanta_runtime', 'loyvanta."BusinessTaxProfile"', 'TRIGGER') IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'Permiso % inesperado en BusinessTaxProfile', 'TRIGGER'; END IF;
  IF has_table_privilege('loyvanta_runtime', 'loyvanta."BusinessPayment"', 'SELECT') IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'Permiso % inesperado en BusinessPayment', 'SELECT'; END IF;
  IF has_table_privilege('loyvanta_runtime', 'loyvanta."BusinessPayment"', 'INSERT') IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'Permiso % inesperado en BusinessPayment', 'INSERT'; END IF;
  IF has_table_privilege('loyvanta_runtime', 'loyvanta."BusinessPayment"', 'UPDATE') IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'Permiso % inesperado en BusinessPayment', 'UPDATE'; END IF;
  IF has_table_privilege('loyvanta_runtime', 'loyvanta."BusinessPayment"', 'DELETE') IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'Permiso % inesperado en BusinessPayment', 'DELETE'; END IF;
  IF has_table_privilege('loyvanta_runtime', 'loyvanta."BusinessPayment"', 'TRUNCATE') IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'Permiso % inesperado en BusinessPayment', 'TRUNCATE'; END IF;
  IF has_table_privilege('loyvanta_runtime', 'loyvanta."BusinessPayment"', 'REFERENCES') IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'Permiso % inesperado en BusinessPayment', 'REFERENCES'; END IF;
  IF has_table_privilege('loyvanta_runtime', 'loyvanta."BusinessPayment"', 'TRIGGER') IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'Permiso % inesperado en BusinessPayment', 'TRIGGER'; END IF;
  IF has_table_privilege('loyvanta_runtime', 'loyvanta."CouponCode"', 'SELECT') IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'Permiso % inesperado en CouponCode', 'SELECT'; END IF;
  IF has_table_privilege('loyvanta_runtime', 'loyvanta."CouponCode"', 'INSERT') IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'Permiso % inesperado en CouponCode', 'INSERT'; END IF;
  IF has_table_privilege('loyvanta_runtime', 'loyvanta."CouponCode"', 'UPDATE') IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'Permiso % inesperado en CouponCode', 'UPDATE'; END IF;
  IF has_table_privilege('loyvanta_runtime', 'loyvanta."CouponCode"', 'DELETE') IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'Permiso % inesperado en CouponCode', 'DELETE'; END IF;
  IF has_table_privilege('loyvanta_runtime', 'loyvanta."CouponCode"', 'TRUNCATE') IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'Permiso % inesperado en CouponCode', 'TRUNCATE'; END IF;
  IF has_table_privilege('loyvanta_runtime', 'loyvanta."CouponCode"', 'REFERENCES') IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'Permiso % inesperado en CouponCode', 'REFERENCES'; END IF;
  IF has_table_privilege('loyvanta_runtime', 'loyvanta."CouponCode"', 'TRIGGER') IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'Permiso % inesperado en CouponCode', 'TRIGGER'; END IF;
  IF has_table_privilege('loyvanta_runtime', 'loyvanta."BusinessRenewalNotice"', 'SELECT') IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'Permiso % inesperado en BusinessRenewalNotice', 'SELECT'; END IF;
  IF has_table_privilege('loyvanta_runtime', 'loyvanta."BusinessRenewalNotice"', 'INSERT') IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'Permiso % inesperado en BusinessRenewalNotice', 'INSERT'; END IF;
  IF has_table_privilege('loyvanta_runtime', 'loyvanta."BusinessRenewalNotice"', 'UPDATE') IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'Permiso % inesperado en BusinessRenewalNotice', 'UPDATE'; END IF;
  IF has_table_privilege('loyvanta_runtime', 'loyvanta."BusinessRenewalNotice"', 'DELETE') IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'Permiso % inesperado en BusinessRenewalNotice', 'DELETE'; END IF;
  IF has_table_privilege('loyvanta_runtime', 'loyvanta."BusinessRenewalNotice"', 'TRUNCATE') IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'Permiso % inesperado en BusinessRenewalNotice', 'TRUNCATE'; END IF;
  IF has_table_privilege('loyvanta_runtime', 'loyvanta."BusinessRenewalNotice"', 'REFERENCES') IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'Permiso % inesperado en BusinessRenewalNotice', 'REFERENCES'; END IF;
  IF has_table_privilege('loyvanta_runtime', 'loyvanta."BusinessRenewalNotice"', 'TRIGGER') IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'Permiso % inesperado en BusinessRenewalNotice', 'TRIGGER'; END IF;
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
      WHERE n.nspname = 'loyvanta' AND c.relkind = 'r') IS DISTINCT FROM ARRAY['Admin','AssistantRun','BusinessPayment','BusinessRenewalNotice','BusinessSubscription','BusinessTaxProfile','CampaignInvitation','Coupon','CouponCode','FraudAlert','FraudAlertEvent','Lead','Plaza','PlazaCampaign','PointsTransaction','Promotion','PromotionRedemption','Retailer','Store','Subscription','SuperAdmin','SuperAdminAuditLog','User','UserCoupon','_prisma_migrations']::text[] THEN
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
  IF (SELECT count(*) FROM pg_policies WHERE schemaname = 'loyvanta' AND tablename <> '_prisma_migrations') <> 24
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
