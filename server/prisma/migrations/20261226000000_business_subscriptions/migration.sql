-- Loyvanta Elite para quienes pagan: el local (Plan Básico o Pro) y la plaza (Plan Plaza).
-- Es independiente de "Subscription", que solo conserva las suscripciones de socio anteriores.
CREATE TABLE "BusinessSubscription" (
    "id" TEXT NOT NULL,
    "plazaId" TEXT NOT NULL,
    "storeId" TEXT,
    "plan" TEXT NOT NULL,
    "period" TEXT NOT NULL,
    "amountCents" INTEGER NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "providerSubscriptionId" TEXT,
    "checkoutUrl" TEXT,
    "currentPeriodEnd" TIMESTAMP(3),
    "cancelAtPeriodEnd" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "BusinessSubscription_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "BusinessSubscription_status_check" CHECK ("status" IN ('PENDING', 'ACTIVE', 'PAST_DUE', 'CANCELED')),
    CONSTRAINT "BusinessSubscription_period_check" CHECK ("period" IN ('MONTHLY', 'ANNUAL')),
    CONSTRAINT "BusinessSubscription_amount_check" CHECK ("amountCents" > 0),
    -- El Plan Plaza es de la plaza; los demás, de un local.
    CONSTRAINT "BusinessSubscription_plan_check" CHECK (
        ("plan" = 'PLAZA' AND "storeId" IS NULL) OR ("plan" IN ('BASICO', 'PRO') AND "storeId" IS NOT NULL)
    )
);

CREATE UNIQUE INDEX "BusinessSubscription_providerSubscriptionId_key" ON "BusinessSubscription"("providerSubscriptionId");
CREATE INDEX "BusinessSubscription_plazaId_idx" ON "BusinessSubscription"("plazaId");
CREATE INDEX "BusinessSubscription_storeId_idx" ON "BusinessSubscription"("storeId");

-- A lo sumo una suscripción abierta por local y una por plaza. Una con pagos atrasados también
-- cuenta: el proveedor todavía puede cobrarla. Prisma no modela índices parciales: solo viven en SQL.
CREATE UNIQUE INDEX "BusinessSubscription_one_open_per_store" ON "BusinessSubscription"("storeId")
    WHERE "storeId" IS NOT NULL AND "status" IN ('PENDING', 'ACTIVE', 'PAST_DUE');
CREATE UNIQUE INDEX "BusinessSubscription_one_open_per_plaza" ON "BusinessSubscription"("plazaId")
    WHERE "storeId" IS NULL AND "status" IN ('PENDING', 'ACTIVE', 'PAST_DUE');

ALTER TABLE "BusinessSubscription" ADD CONSTRAINT "BusinessSubscription_plazaId_fkey" FOREIGN KEY ("plazaId") REFERENCES "Plaza"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "BusinessSubscription" ADD CONSTRAINT "BusinessSubscription_storeId_plazaId_fkey" FOREIGN KEY ("storeId", "plazaId") REFERENCES "Store"("id", "plazaId") ON DELETE RESTRICT ON UPDATE CASCADE;
