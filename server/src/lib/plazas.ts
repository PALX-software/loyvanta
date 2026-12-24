import bcrypt from "bcryptjs";
import { randomBytes } from "crypto";
import { z } from "zod";

export const PLAZA_STATUSES = ["DRAFT", "ACTIVE", "SUSPENDED"] as const;
export type PlazaStatus = (typeof PLAZA_STATUSES)[number];

// Same rule as the Plaza_slug_check constraint in SQL.
export const SLUG_RE = /^[a-z0-9]+(-[a-z0-9]+)*$/;
export const slugSchema = z
  .string()
  .trim()
  .min(3, "El identificador de la plaza debe tener al menos 3 caracteres")
  .max(48)
  .regex(SLUG_RE, "Usa minúsculas, números y guiones (por ejemplo: plaza-alameda)");

// What anyone may see about a plaza: no tax data, contacts or internal settings.
export const PUBLIC_PLAZA_SELECT = { id: true, slug: true, name: true, city: true, logoUrl: true } as const;

export function publicPlaza(p: { id: string; slug: string; name: string; city: string | null; logoUrl: string | null }) {
  return { id: p.id, slug: p.slug, name: p.name, city: p.city, logoUrl: p.logoUrl };
}

/** bcrypt hash of a random value: compared when there is no account, so timing does not tell. */
export const DUMMY_PASSWORD_HASH = bcrypt.hashSync(randomBytes(16).toString("hex"), 10);
// Superadmin passwords are hashed at cost 12 (lib/platform.ts, routes/superadminAuth.ts).
export const DUMMY_SUPERADMIN_PASSWORD_HASH = bcrypt.hashSync(randomBytes(16).toString("hex"), 12);
