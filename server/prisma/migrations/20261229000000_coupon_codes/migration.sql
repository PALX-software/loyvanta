-- Código de un solo uso con el que el locatario valida un cupón, y motivo por el que terminó un
-- plan de Loyvanta Elite sin que nadie lo cancelara (contracargo).

ALTER TABLE "BusinessSubscription" ADD COLUMN "endReason" TEXT;
ALTER TABLE "BusinessSubscription" ADD CONSTRAINT "BusinessSubscription_endReason_check" CHECK ("endReason" IS NULL OR "endReason" = 'CHARGEBACK');

CREATE UNIQUE INDEX "UserCoupon_id_plazaId_key" ON "UserCoupon"("id", "plazaId");

CREATE TABLE "CouponCode" (
    "userCouponId" TEXT NOT NULL,
    "plazaId" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "usedAt" TIMESTAMP(3),
    "storeId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CouponCode_pkey" PRIMARY KEY ("userCouponId"),
    CONSTRAINT "CouponCode_used_check" CHECK (("usedAt" IS NULL) = ("storeId" IS NULL))
);

CREATE UNIQUE INDEX "CouponCode_userCouponId_plazaId_key" ON "CouponCode"("userCouponId", "plazaId");
CREATE UNIQUE INDEX "CouponCode_plazaId_code_key" ON "CouponCode"("plazaId", "code");
CREATE INDEX "CouponCode_storeId_idx" ON "CouponCode"("storeId");

ALTER TABLE "CouponCode" ADD CONSTRAINT "CouponCode_plazaId_fkey" FOREIGN KEY ("plazaId") REFERENCES "Plaza"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "CouponCode" ADD CONSTRAINT "CouponCode_userCouponId_plazaId_fkey" FOREIGN KEY ("userCouponId", "plazaId") REFERENCES "UserCoupon"("id", "plazaId") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "CouponCode" ADD CONSTRAINT "CouponCode_storeId_plazaId_fkey" FOREIGN KEY ("storeId", "plazaId") REFERENCES "Store"("id", "plazaId") ON DELETE RESTRICT ON UPDATE CASCADE;
