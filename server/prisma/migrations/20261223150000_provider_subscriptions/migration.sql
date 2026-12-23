-- Suscripciones Elite independientes del proveedor de pago (Stripe o Mercado Pago).
CREATE TABLE "Subscription" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "providerSubscriptionId" TEXT,
    "providerCheckoutId" TEXT,
    "checkoutUrl" TEXT,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "currentPeriodEnd" TIMESTAMP(3),
    "cancelAtPeriodEnd" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Subscription_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "Subscription_provider_check" CHECK ("provider" IN ('STRIPE', 'MERCADOPAGO')),
    CONSTRAINT "Subscription_status_check" CHECK ("status" IN ('PENDING', 'ACTIVE', 'PAST_DUE', 'CANCELED'))
);

CREATE UNIQUE INDEX "Subscription_provider_providerSubscriptionId_key" ON "Subscription"("provider", "providerSubscriptionId");
CREATE INDEX "Subscription_userId_idx" ON "Subscription"("userId");

-- A lo sumo una suscripción abierta (pendiente de pago o activa) por miembro, sin importar
-- el proveedor. Prisma no modela índices parciales: este índice solo vive en SQL.
CREATE UNIQUE INDEX "Subscription_one_open_per_user" ON "Subscription"("userId") WHERE "status" IN ('PENDING', 'ACTIVE');

ALTER TABLE "Subscription" ADD CONSTRAINT "Subscription_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Backfill: cada suscripción de Stripe ya guardada en User pasa a la tabla nueva.
-- Un miembro tiene a lo sumo un stripeSubscriptionId, así que el índice parcial se cumple.
INSERT INTO "Subscription" ("id", "userId", "provider", "providerSubscriptionId", "status", "currentPeriodEnd", "cancelAtPeriodEnd")
SELECT
    'bf_' || md5("id" || ':' || "stripeSubscriptionId"),
    "id",
    'STRIPE',
    "stripeSubscriptionId",
    CASE "subscriptionStatus" WHEN 'ACTIVE' THEN 'ACTIVE' WHEN 'PAST_DUE' THEN 'PAST_DUE' ELSE 'CANCELED' END,
    "subscriptionRenewsAt",
    "subscriptionStatus" = 'ACTIVE' AND "subscriptionCancelAtPeriodEnd"
FROM "User"
WHERE "stripeSubscriptionId" IS NOT NULL;
