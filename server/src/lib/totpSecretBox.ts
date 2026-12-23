import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from "crypto";

// SuperAdmin.totpSecret is stored encrypted with AES-256-GCM, with its own key
// (TOTP_ENCRYPTION_KEY, at least 32 characters, required in production). A database dump alone
// does not reveal the second factor. Format: "v1:<iv>:<tag>:<ciphertext>", base64url.
const VERSION = "v1";
const INFO = "loyvanta-totp-secret-v1";
export const MIN_TOTP_KEY_LENGTH = 32;

export class TotpKeyError extends Error {}

function key(env: NodeJS.ProcessEnv = process.env): Buffer {
  const raw = env.TOTP_ENCRYPTION_KEY;
  if (raw) {
    if (raw.length < MIN_TOTP_KEY_LENGTH) throw new TotpKeyError(`TOTP_ENCRYPTION_KEY must have at least ${MIN_TOTP_KEY_LENGTH} characters.`);
    return Buffer.from(hkdfSync("sha256", raw, "", INFO, 32));
  }
  // Development and tests only: production refuses to start without its own key
  // (assertProductionEnvironment). Derived from JWT_SECRET with a different label.
  if (env.NODE_ENV === "production" || !env.JWT_SECRET) throw new TotpKeyError("Set TOTP_ENCRYPTION_KEY.");
  return Buffer.from(hkdfSync("sha256", env.JWT_SECRET, "", `${INFO}-dev`, 32));
}

export function encryptTotpSecret(secret: string, env?: NodeJS.ProcessEnv): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key(env), iv);
  const ciphertext = Buffer.concat([cipher.update(secret, "utf8"), cipher.final()]);
  return [VERSION, iv.toString("base64url"), cipher.getAuthTag().toString("base64url"), ciphertext.toString("base64url")].join(":");
}

/** The base32 secret, or null if the value is not ours (wrong key, tampered or not encrypted). */
export function decryptTotpSecret(stored: string, env?: NodeJS.ProcessEnv): string | null {
  const parts = stored.split(":");
  if (parts.length !== 4 || parts[0] !== VERSION) return null;
  try {
    const decipher = createDecipheriv("aes-256-gcm", key(env), Buffer.from(parts[1], "base64url"));
    decipher.setAuthTag(Buffer.from(parts[2], "base64url"));
    return Buffer.concat([decipher.update(Buffer.from(parts[3], "base64url")), decipher.final()]).toString("utf8");
  } catch (err) {
    if (err instanceof TotpKeyError) throw err;
    return null;
  }
}
