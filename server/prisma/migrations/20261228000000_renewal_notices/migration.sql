-- Avisos por correo antes de cada renovación de Loyvanta Elite (docs/adr-cobro-elite-negocios.md).

-- El próximo cobro que informa Mercado Pago. Puede no coincidir con currentPeriodEnd, que es hasta
-- cuándo se conserva el plan.
ALTER TABLE "BusinessSubscription" ADD COLUMN "nextChargeAt" TIMESTAMP(3);

-- Cada renglón es la constancia de un aviso: qué se cobrará, cuándo, a quién se avisó y cuándo.
CREATE TABLE "BusinessRenewalNotice" (
    "id" TEXT NOT NULL,
    "plazaId" TEXT NOT NULL,
    "subscriptionId" TEXT NOT NULL,
    "renewsAt" TIMESTAMP(3) NOT NULL,
    "amountCents" INTEGER NOT NULL,
    "recipients" TEXT[] NOT NULL,
    "claimedAt" TIMESTAMP(3) NOT NULL,
    "sentAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "BusinessRenewalNotice_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "BusinessRenewalNotice_amount_check" CHECK ("amountCents" > 0),
    CONSTRAINT "BusinessRenewalNotice_recipients_check" CHECK (cardinality("recipients") > 0)
);

CREATE INDEX "BusinessRenewalNotice_plazaId_idx" ON "BusinessRenewalNotice"("plazaId");
CREATE INDEX "BusinessRenewalNotice_subscriptionId_renewsAt_idx" ON "BusinessRenewalNotice"("subscriptionId", "renewsAt");

ALTER TABLE "BusinessRenewalNotice" ADD CONSTRAINT "BusinessRenewalNotice_plazaId_fkey" FOREIGN KEY ("plazaId") REFERENCES "Plaza"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "BusinessRenewalNotice" ADD CONSTRAINT "BusinessRenewalNotice_subscriptionId_plazaId_fkey" FOREIGN KEY ("subscriptionId", "plazaId") REFERENCES "BusinessSubscription"("id", "plazaId") ON DELETE RESTRICT ON UPDATE CASCADE;
