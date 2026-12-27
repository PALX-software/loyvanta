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
