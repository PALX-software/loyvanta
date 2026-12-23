import { createHmac, randomBytes, timingSafeEqual } from "crypto";

// TOTP (RFC 6238) on HOTP (RFC 4226) with node:crypto only: no third-party dependency.
// Defaults are what authenticator apps expect: HMAC-SHA1, 6 digits, 30-second steps.

const BASE32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
export const TOTP_STEP_SECONDS = 30;
export const TOTP_DIGITS = 6;

export function base32Encode(bytes: Buffer): string {
  let bits = 0;
  let value = 0;
  let out = "";
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += BASE32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += BASE32[(value << (5 - bits)) & 31];
  return out;
}

export function base32Decode(text: string): Buffer {
  const clean = text.toUpperCase().replace(/=+$/, "").replace(/\s+/g, "");
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const char of clean) {
    const index = BASE32.indexOf(char);
    if (index === -1) throw new Error("Base32 no válido");
    value = (value << 5) | index;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

export type HotpAlgorithm = "sha1" | "sha256" | "sha512";

/** HOTP value (RFC 4226, section 5.3) for a counter. */
export function hotp(key: Buffer, counter: number, digits = TOTP_DIGITS, algorithm: HotpAlgorithm = "sha1"): string {
  const message = Buffer.alloc(8);
  message.writeBigUInt64BE(BigInt(counter));
  const hmac = createHmac(algorithm, key).update(message).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const binary =
    ((hmac[offset] & 0x7f) << 24) | (hmac[offset + 1] << 16) | (hmac[offset + 2] << 8) | hmac[offset + 3];
  return String(binary % 10 ** digits).padStart(digits, "0");
}

/** Time step (counter) for a moment, in seconds since the epoch. */
export function totpStep(nowMs = Date.now()) {
  return Math.floor(nowMs / 1000 / TOTP_STEP_SECONDS);
}

export function totpAt(secretBase32: string, nowMs = Date.now(), digits = TOTP_DIGITS, algorithm: HotpAlgorithm = "sha1") {
  return hotp(base32Decode(secretBase32), totpStep(nowMs), digits, algorithm);
}

/**
 * The time step a code matches, within ±window steps of now (clock drift), or null.
 * The caller stores the accepted step and refuses steps not newer than it (no replay).
 */
export function verifyTotp(secretBase32: string, code: string, nowMs = Date.now(), window = 1): number | null {
  if (!/^\d{6}$/.test(code)) return null;
  const key = base32Decode(secretBase32);
  const current = totpStep(nowMs);
  for (let delta = -window; delta <= window; delta++) {
    const step = current + delta;
    const expected = Buffer.from(hotp(key, step));
    if (timingSafeEqual(expected, Buffer.from(code))) return step;
  }
  return null;
}

/** New random secret: 20 bytes (160 bits, the RFC 4226 recommendation) in base32. */
export function generateTotpSecret() {
  return base32Encode(randomBytes(20));
}

/** otpauth:// URI that authenticator apps read from a QR code. */
export function otpauthUri(account: string, secretBase32: string, issuer = "Loyvanta") {
  const label = encodeURIComponent(`${issuer}:${account}`);
  const params = new URLSearchParams({
    secret: secretBase32,
    issuer,
    algorithm: "SHA1",
    digits: String(TOTP_DIGITS),
    period: String(TOTP_STEP_SECONDS),
  });
  return `otpauth://totp/${label}?${params.toString()}`;
}
