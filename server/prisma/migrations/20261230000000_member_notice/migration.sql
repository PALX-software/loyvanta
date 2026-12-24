-- Constancia del aviso de privacidad que vio cada socio y datos para eliminar cuentas sin uso.
ALTER TABLE "User" ADD COLUMN "privacyNoticeVersion" TEXT,
ADD COLUMN "privacyNoticeAt" TIMESTAMP(3),
ADD COLUMN "lastActiveAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
ADD COLUMN "inactivityNoticeAt" TIMESTAMP(3),
ADD COLUMN "inactivityTriedAt" TIMESTAMP(3);

CREATE INDEX "User_lastActiveAt_idx" ON "User"("lastActiveAt");
