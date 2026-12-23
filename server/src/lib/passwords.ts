import { randomBytes } from "crypto";
import { z } from "zod";

export const changePasswordSchema = z.object({
  currentPassword: z.string().min(1).max(200),
  newPassword: z.string().min(8, "La contraseña nueva debe tener al menos 8 caracteres").max(200),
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
