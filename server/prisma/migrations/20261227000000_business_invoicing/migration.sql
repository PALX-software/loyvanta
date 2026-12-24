-- Facturación de Loyvanta Elite (docs/adr-cobro-elite-negocios.md): consentimiento de cada
-- contratación, datos fiscales de quien paga y registro de cobros con su factura (CFDI), que se
-- emite fuera de Loyvanta.

-- Versión de las condiciones que aceptó quien contrató, y cuándo.
ALTER TABLE "BusinessSubscription" ADD COLUMN "termsVersion" TEXT;
ALTER TABLE "BusinessSubscription" ADD COLUMN "termsAcceptedAt" TIMESTAMP(3);
ALTER TABLE "BusinessSubscription" ADD CONSTRAINT "BusinessSubscription_terms_check"
    CHECK (("termsVersion" IS NULL) = ("termsAcceptedAt" IS NULL));
-- Última vez que la plataforma comprobó sus cobros en Mercado Pago.
ALTER TABLE "BusinessSubscription" ADD COLUMN "paymentsCheckedAt" TIMESTAMP(3);
-- Un cobro siempre pertenece al mismo local o plaza que su suscripción.
CREATE UNIQUE INDEX "BusinessSubscription_id_plazaId_key" ON "BusinessSubscription"("id", "plazaId");

CREATE TABLE "BusinessTaxProfile" (
    "id" TEXT NOT NULL,
    "plazaId" TEXT NOT NULL,
    "storeId" TEXT,
    "taxId" TEXT NOT NULL,
    "legalName" TEXT NOT NULL,
    "taxRegime" TEXT NOT NULL,
    "postalCode" TEXT NOT NULL,
    "cfdiUse" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "BusinessTaxProfile_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "BusinessTaxProfile_postalCode_check" CHECK ("postalCode" ~ '^[0-9]{5}$'),
    CONSTRAINT "BusinessTaxProfile_taxRegime_check" CHECK ("taxRegime" ~ '^[0-9]{3}$'),
    CONSTRAINT "BusinessTaxProfile_cfdiUse_check" CHECK ("cfdiUse" IN ('G03', 'S01'))
);

-- Un solo juego de datos por local y uno por plaza. Prisma no modela índices parciales.
CREATE UNIQUE INDEX "BusinessTaxProfile_one_per_store" ON "BusinessTaxProfile"("storeId") WHERE "storeId" IS NOT NULL;
CREATE UNIQUE INDEX "BusinessTaxProfile_one_per_plaza" ON "BusinessTaxProfile"("plazaId") WHERE "storeId" IS NULL;
CREATE INDEX "BusinessTaxProfile_plazaId_idx" ON "BusinessTaxProfile"("plazaId");

ALTER TABLE "BusinessTaxProfile" ADD CONSTRAINT "BusinessTaxProfile_plazaId_fkey" FOREIGN KEY ("plazaId") REFERENCES "Plaza"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "BusinessTaxProfile" ADD CONSTRAINT "BusinessTaxProfile_storeId_plazaId_fkey" FOREIGN KEY ("storeId", "plazaId") REFERENCES "Store"("id", "plazaId") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "BusinessPayment" (
    "id" TEXT NOT NULL,
    "plazaId" TEXT NOT NULL,
    "subscriptionId" TEXT NOT NULL,
    "providerPaymentId" TEXT NOT NULL,
    "amountCents" INTEGER NOT NULL,
    "status" TEXT NOT NULL,
    "paidAt" TIMESTAMP(3) NOT NULL,
    "invoiceUuid" TEXT,
    "invoiceTaxId" TEXT,
    "invoicedAt" TIMESTAMP(3),
    "replacedInvoiceUuids" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "BusinessPayment_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "BusinessPayment_status_check" CHECK ("status" IN ('APPROVED', 'REFUNDED', 'CHARGED_BACK')),
    CONSTRAINT "BusinessPayment_amount_check" CHECK ("amountCents" > 0),
    CONSTRAINT "BusinessPayment_invoice_check" CHECK (
        ("invoiceUuid" IS NULL AND "invoiceTaxId" IS NULL AND "invoicedAt" IS NULL)
        OR ("invoiceUuid" IS NOT NULL AND "invoiceTaxId" IS NOT NULL AND "invoicedAt" IS NOT NULL)
    )
);

CREATE UNIQUE INDEX "BusinessPayment_providerPaymentId_key" ON "BusinessPayment"("providerPaymentId");
CREATE INDEX "BusinessPayment_plazaId_idx" ON "BusinessPayment"("plazaId");
CREATE INDEX "BusinessPayment_subscriptionId_idx" ON "BusinessPayment"("subscriptionId");
CREATE INDEX "BusinessPayment_paidAt_idx" ON "BusinessPayment"("paidAt");

ALTER TABLE "BusinessPayment" ADD CONSTRAINT "BusinessPayment_plazaId_fkey" FOREIGN KEY ("plazaId") REFERENCES "Plaza"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "BusinessPayment" ADD CONSTRAINT "BusinessPayment_subscriptionId_plazaId_fkey" FOREIGN KEY ("subscriptionId", "plazaId") REFERENCES "BusinessSubscription"("id", "plazaId") ON DELETE RESTRICT ON UPDATE CASCADE;
