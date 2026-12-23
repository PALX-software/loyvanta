import { createHash, createHmac } from "crypto";
import { Router } from "express";
import { z } from "zod";
import { TOO_MANY_REQUESTS, leadRateLimit, mappedIpv4, releaseLeadQuota, takeLeadQuota } from "../lib/authRateLimit";
import { prisma } from "../lib/prisma";

// Public contact form of the landing page. No auth and no read endpoint: operators read
// the Lead table with a read-only connection (docs/operacion/leads.md), never the runtime role.
const router = Router();

export const LEAD_ROLES = ["PLAZA_ADMIN", "RETAILER", "OTHER"] as const;
export const LEAD_PLANS = ["BASICO", "PRO", "PLAZA"] as const;

/** Name of the hidden honeypot field. Meaningless on purpose so autofill never fills it. */
export const HONEYPOT_FIELD = "f7c2";

const INVALID = "Revisa los datos del formulario.";
export const MIN_PHONE_DIGITS = 7;

// C0/C1 controls (NUL makes Postgres fail), bidi overrides that can disguise text, and, for
// single-line fields, line breaks and tabs.
const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/;
const LINE_BREAK = /[\t\n\r\u2028\u2029]/;
const BIDI = /[\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/;
// Invisible characters: controls, format characters (zero-width, BOM, soft hyphen) and spaces.
const INVISIBLE = /[\p{Cc}\p{Cf}\p{Z}\s\u3164\u115f\u1160\uffa0]/gu;

function safeText(value: string, multiline: boolean) {
  if (CONTROL.test(value) || BIDI.test(value)) return false;
  if (!multiline && LINE_BREAK.test(value)) return false;
  return value.replace(INVISIBLE, "") !== "";
}

const text = (max: number, multiline = false) =>
  z.string().trim().min(1).max(max).refine((v) => safeText(v, multiline));
// Empty strings and null from the form mean "not provided".
const blankToUndefined = (v: unknown) => ((typeof v === "string" && v.trim() === "") || v === null ? undefined : v);
const optionalText = (max: number, multiline = false) => z.preprocess(blankToUndefined, text(max, multiline).optional());

const leadSchema = z.strictObject({
  name: text(120),
  company: text(160),
  city: text(120),
  storeCount: z.preprocess((v) => (v === "" || v === null ? undefined : v), z.number().int().min(1).max(10_000).optional()),
  email: z.string().trim().toLowerCase().max(254).pipe(z.email()),
  // At least 7 digits: "+++ ---" or "(1)" is not a phone number.
  phone: z.preprocess(
    blankToUndefined,
    z.string().trim().regex(/^[0-9+ ()-]{7,40}$/).refine((v) => (v.match(/\d/g)?.length ?? 0) >= MIN_PHONE_DIGITS).optional()
  ),
  role: z.enum(LEAD_ROLES),
  plan: z.preprocess((v) => (v === "" || v === null ? undefined : v), z.enum(LEAD_PLANS).optional()),
  message: optionalText(1000, true),
  privacyAccepted: z.literal(true),
  // Honeypot: hidden from people, filled in by naive bots.
  [HONEYPOT_FIELD]: z.string().max(500).optional(),
  // Previous honeypot name, still accepted while cached copies of the old page are around.
  website: z.string().max(500).optional(),
});

// The IP is only kept as a keyed hash, enough to spot repeated submissions without storing
// personal network data. LEAD_IP_HASH_KEY (optional, its own secret) lets the key be rotated
// independently; without it the key is derived from JWT_SECRET, never stored alongside.
function hashKey() {
  const dedicated = process.env.LEAD_IP_HASH_KEY;
  if (dedicated && dedicated.trim() !== "") return createHash("sha256").update(`loyvanta-lead-ip-key:${dedicated}`).digest();
  return createHash("sha256").update(`loyvanta-lead-ip:${process.env.JWT_SECRET ?? ""}`).digest();
}

export function hashIp(ip: string) {
  const normalized = mappedIpv4(ip) ?? ip;
  return createHmac("sha256", hashKey()).update(normalized).digest("hex");
}

// Keyed hash of an e-mail for the logs (never the e-mail itself): lets operators tell
// whether the dropped submissions come from one address or many. Same key as hashIp,
// separate domain; shortened, since it only has to group log lines.
export function hashEmailForLog(email: string) {
  return createHmac("sha256", hashKey()).update(`lead-email:${email}`).digest("hex").slice(0, 16);
}

router.post("/leads", leadRateLimit, async (req, res) => {
  const parsed = leadSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: INVALID });
  const { [HONEYPOT_FIELD]: trap, website, privacyAccepted: _accepted, ...lead } = parsed.data;
  if ((trap && trap.trim() !== "") || (website && website.trim() !== "")) return res.status(201).json({ ok: true });

  const quota = takeLeadQuota(lead.email);
  // Instance-wide cap (docs/operacion/leads.md): a real 429, the form asks to retry later.
  if (quota === "global") return res.status(429).json({ error: TOO_MANY_REQUESTS });
  // The same e-mail already sent enough requests today: answered as if stored, so the
  // response does not reveal which e-mails are in use. Logged without the e-mail.
  if (quota === "email") {
    console.warn("[leads] Solicitud descartada: límite diario por correo alcanzado", { emailHash: hashEmailForLog(lead.email) });
    return res.status(201).json({ ok: true });
  }

  const userAgent = req.get("user-agent")?.slice(0, 256) || null;
  // createMany issues a plain INSERT without RETURNING, so the restricted runtime role
  // only needs INSERT on this table (no SELECT): see infra/supabase/dedicated-setup.py and
  // test/leadsInsertOnly.test.ts.
  try {
    await prisma.lead.createMany({
      data: [{
        ...lead,
        storeCount: lead.storeCount ?? null,
        phone: lead.phone ?? null,
        plan: lead.plan ?? null,
        message: lead.message ?? null,
        privacyAcceptedAt: new Date(),
        ipHash: hashIp(req.ip ?? ""),
        userAgent,
      }],
    });
  } catch (err) {
    // Nothing was stored: the submission must not use up the hourly or per-e-mail budget.
    releaseLeadQuota(lead.email);
    throw err;
  }
  res.status(201).json({ ok: true });
});

export default router;
