import bcrypt from "bcryptjs";
import { Router } from "express";
import { z } from "zod";
import { validationErrorBody } from "../lib/validationError";
import { prisma } from "../lib/prisma";
import { loginRateLimit, takeCodeAttempt, TOO_MANY_REQUESTS } from "../lib/authRateLimit";
import { DUMMY_SUPERADMIN_PASSWORD_HASH } from "../lib/plazas";
import { generateTotpSecret, otpauthUri, verifyTotp } from "../lib/totp";
import { decryptTotpSecret, encryptTotpSecret } from "../lib/totpSecretBox";
import { writeAudit } from "../lib/audit";
import { createRateLimiter } from "../assistant/rateLimit";
import {
  requireSuperAdmin,
  requireSuperAdminSetup,
  signSuperAdminSetupToken,
  signSuperAdminToken,
  SuperAdminRequest,
} from "../middleware/superadmin";

// Platform superadmin sign-in. Accounts are created only from the command line
// (npm run superadmin:create); there is no sign-up over HTTP.
const router = Router();

// Stricter than the plaza logins, every 15 minutes: 5 failures per e-mail and address, 25 per
// e-mail from any address, 20 per IP, and 5 wrong codes once the password is right.
const superAdminLoginLimit = loginRateLimit("superadmin", { failuresPerIp: 20, failuresPerEmail: 5 });

// Setup attempts (TOTP code + new password) per account: 10 every 15 minutes.
const allowSetupAttempt = createRateLimiter(10, 15 * 60 * 1000);

const LOGIN_FAILED = { error: "Correo o contraseña incorrectos." };
const MIN_PASSWORD = 12;

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1).max(200),
  code: z.string().trim().optional(),
});

/** Accepts a TOTP code once: the step must be newer than the last one used (no replay). */
async function consumeTotp(superAdminId: string, storedSecret: string, code: string) {
  const secret = decryptTotpSecret(storedSecret);
  if (!secret) return false;
  const step = verifyTotp(secret, code);
  if (step === null) return false;
  const { count } = await prisma.superAdmin.updateMany({
    where: { id: superAdminId, OR: [{ totpLastStep: null }, { totpLastStep: { lt: step } }] },
    data: { totpLastStep: step },
  });
  return count === 1;
}

router.post("/login", superAdminLoginLimit, async (req, res) => {
  const parsed = loginSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json(validationErrorBody(parsed.error));
  const { email, password, code } = parsed.data;

  const account = await prisma.superAdmin.findUnique({ where: { email } });
  const valid = await bcrypt.compare(password, account?.passwordHash ?? DUMMY_SUPERADMIN_PASSWORD_HASH);
  if (!account || !valid) return res.status(401).json(LOGIN_FAILED);

  // First sign-in (or after a reset): set up TOTP and replace the temporary password.
  if (!account.totpEnabledAt || !account.totpSecret || account.mustChangePassword) {
    return res.json({
      setupRequired: true,
      setupToken: signSuperAdminSetupToken(account.id, account.passwordChangedAt),
      // Marcado como activo pero sin secreto (estado inconsistente): se configura de nuevo.
      totpConfigured: !!(account.totpEnabledAt && account.totpSecret),
      passwordChangeRequired: account.mustChangePassword,
    });
  }
  // Asking for the code is not a failed attempt (the password was right). This confirms a
  // correct password to whoever has it: accepted and documented in the ADR; the code is
  // still required and wrong codes count towards the limit.
  if (!code) {
    res.locals.notALoginFailure = true;
    return res.status(401).json({ error: "Ingresa el código de tu app de autenticación.", code: "TOTP_REQUIRED" });
  }
  const attempt = takeCodeAttempt(account.id);
  if (!attempt) return res.status(429).json({ error: TOO_MANY_REQUESTS });
  if (!(await consumeTotp(account.id, account.totpSecret, code))) {
    return res.status(401).json({ error: "El código no es válido o ya se usó. Espera el siguiente.", code: "TOTP_INVALID" });
  }

  attempt.accepted();
  await prisma.$transaction((tx) => writeAudit(tx, { superAdminId: account.id, action: "LOGIN", ip: req.ip }));
  res.set("Cache-Control", "no-store");
  res.json({ token: signSuperAdminToken(account.id, account.passwordChangedAt), superAdmin: { id: account.id, name: account.name, email: account.email } });
});

// Generates the TOTP secret and shows it once (otpauth URI for the QR code). Calling it again
// before confirming replaces the secret, so an old QR code stops working.
router.post("/setup/totp", requireSuperAdminSetup, async (req: SuperAdminRequest, res) => {
  const account = await prisma.superAdmin.findUniqueOrThrow({ where: { id: req.superAdminId } });
  if (account.totpEnabledAt && account.totpSecret) {
    return res.status(409).json({ error: "Tu segundo factor ya está configurado.", code: "TOTP_ALREADY_CONFIGURED" });
  }
  const secret = generateTotpSecret();
  await prisma.superAdmin.update({ where: { id: account.id }, data: { totpSecret: encryptTotpSecret(secret), totpLastStep: null, totpEnabledAt: null } });
  res.set("Cache-Control", "no-store");
  res.json({ secret, otpauthUri: otpauthUri(account.email, secret) });
});

const completeSchema = z.object({
  code: z.string().trim(),
  newPassword: z.string().min(MIN_PASSWORD, `La contraseña nueva debe tener al menos ${MIN_PASSWORD} caracteres`).max(200).optional(),
});

// Confirms TOTP with a first code and sets the new password; returns a full session.
router.post("/setup/complete", requireSuperAdminSetup, async (req: SuperAdminRequest, res) => {
  if (!allowSetupAttempt(`setup:${req.superAdminId}`)) {
    return res.status(429).json({ error: "Demasiados intentos. Espera unos minutos y vuelve a intentarlo." });
  }
  const parsed = completeSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json(validationErrorBody(parsed.error));
  const account = await prisma.superAdmin.findUniqueOrThrow({ where: { id: req.superAdminId } });
  if (!account.totpSecret) {
    return res.status(409).json({ error: "Primero genera el código QR de tu segundo factor.", code: "TOTP_NOT_STARTED" });
  }
  const { code, newPassword } = parsed.data;
  if (account.mustChangePassword) {
    if (!newPassword) return res.status(400).json({ error: `Elige una contraseña nueva de al menos ${MIN_PASSWORD} caracteres.`, code: "PASSWORD_REQUIRED" });
    if (await bcrypt.compare(newPassword, account.passwordHash)) {
      return res.status(400).json({ error: "La contraseña nueva debe ser distinta de la temporal.", code: "PASSWORD_UNCHANGED" });
    }
  }
  if (!(await consumeTotp(account.id, account.totpSecret, code))) {
    return res.status(400).json({ error: "El código no es válido o ya se usó. Revisa la hora de tu teléfono y vuelve a intentar.", code: "TOTP_INVALID" });
  }

  const updated = await prisma.$transaction(async (tx) => {
    const row = await tx.superAdmin.update({
      where: { id: account.id },
      data: {
        totpEnabledAt: account.totpEnabledAt ?? new Date(),
        ...(account.mustChangePassword && newPassword
          ? { passwordHash: await bcrypt.hash(newPassword, 12), mustChangePassword: false, passwordChangedAt: new Date() }
          : {}),
      },
      select: { passwordChangedAt: true },
    });
    await writeAudit(tx, { superAdminId: account.id, action: "SETUP_COMPLETE", ip: req.ip });
    return row;
  });
  res.set("Cache-Control", "no-store");
  res.json({ token: signSuperAdminToken(account.id, updated.passwordChangedAt), superAdmin: { id: account.id, name: account.name, email: account.email } });
});

router.get("/me", requireSuperAdmin, async (req: SuperAdminRequest, res) => {
  const account = await prisma.superAdmin.findUniqueOrThrow({
    where: { id: req.superAdminId },
    select: { id: true, name: true, email: true },
  });
  res.json(account);
});

export default router;
