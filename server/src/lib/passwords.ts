import { randomBytes } from "crypto";
import { z } from "zod";
import { createRateLimiter } from "../assistant/rateLimit";

/** Minimum length of a password chosen by a plaza account (admin, retailer). */
export const MIN_ACCOUNT_PASSWORD = 8;

// Password change attempts per account: 10 every 15 minutes (a stolen session cannot be used
// to guess the current password at full speed).
const allowPasswordAttempt = createRateLimiter(Number(process.env.PASSWORD_CHANGE_MAX_ATTEMPTS) || 10, 15 * 60 * 1000);

export function passwordAttemptAllowed(key: string) {
  return allowPasswordAttempt(key);
}

export const TOO_MANY_PASSWORD_ATTEMPTS = {
  error: "Demasiados intentos. Espera unos minutos y vuelve a intentarlo.",
  code: "TOO_MANY_ATTEMPTS",
};

export const changePasswordSchema = z.object({
  currentPassword: z.string().min(1).max(200),
  newPassword: z.string().min(MIN_ACCOUNT_PASSWORD, `La contraseña nueva debe tener al menos ${MIN_ACCOUNT_PASSWORD} caracteres`).max(200),
});

export const PASSWORD_UNCHANGED = { error: "La contraseña nueva debe ser distinta de la actual.", code: "PASSWORD_UNCHANGED" };

// No look-alike characters (0/O, 1/l/I), so it can be read aloud or copied by hand.
const ALPHABET = "abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789";

/**
 * Random temporary password (default 20 characters, about 116 bits). Shown once to whoever
 * creates the account and must be changed on first sign-in.
 */
export function temporaryPassword(length = 20): string {
  const bytes = randomBytes(length * 2);
  let out = "";
  // Rejection sampling: only bytes below the largest multiple of the alphabet size are used.
  const limit = 256 - (256 % ALPHABET.length);
  for (const b of bytes) {
    if (b >= limit) continue;
    out += ALPHABET[b % ALPHABET.length];
    if (out.length === length) return out;
  }
  return out + temporaryPassword(length - out.length);
}
