import { createHash, createHmac } from "crypto";
import { Router } from "express";
import { z } from "zod";
import { leadRateLimit } from "../lib/authRateLimit";
import { prisma } from "../lib/prisma";

// Public contact form of the landing page. No auth and no read endpoint: admins read
// the Lead table directly from the database for now.
const router = Router();

export const LEAD_ROLES = ["PLAZA_ADMIN", "RETAILER", "OTHER"] as const;
export const LEAD_PLANS = ["BASICO", "PRO", "PLAZA"] as const;

const INVALID = "Revisa los datos del formulario.";

const text = (max: number) => z.string().trim().min(1).max(max);
// Empty strings and null from the form mean "not provided".
const optionalText = (max: number) =>
  z.preprocess((v) => (typeof v === "string" && v.trim() === "") || v === null ? undefined : v, text(max).optional());

const leadSchema = z.strictObject({
  name: text(120),
  company: text(160),
  city: text(120),
  storeCount: z.preprocess((v) => (v === "" || v === null ? undefined : v), z.number().int().min(1).max(10_000).optional()),
  email: z.string().trim().toLowerCase().max(254).pipe(z.email()),
  phone: optionalText(40),
  role: z.enum(LEAD_ROLES),
  plan: z.preprocess((v) => (v === "" || v === null ? undefined : v), z.enum(LEAD_PLANS).optional()),
  message: optionalText(1000),
  privacyAccepted: z.literal(true),
  // Honeypot: hidden from people, filled in by naive bots.
  website: z.string().max(500).optional(),
});

// The IP is only kept as a keyed hash, enough to spot repeated submissions without storing
// personal network data. The key is derived from JWT_SECRET so it is never stored alongside.
function hashIp(ip: string) {
  const key = createHash("sha256").update(`loyvanta-lead-ip:${process.env.JWT_SECRET ?? ""}`).digest();
  return createHmac("sha256", key).update(ip).digest("hex");
}

router.post("/leads", leadRateLimit, async (req, res) => {
  const parsed = leadSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: INVALID });
  const { website, privacyAccepted: _accepted, ...lead } = parsed.data;
  if (website && website.trim() !== "") return res.status(201).json({ ok: true });

  const userAgent = req.get("user-agent")?.slice(0, 256) || null;
  // createMany issues a plain INSERT without RETURNING, so the restricted runtime role
  // only needs INSERT on this table (no SELECT): see infra/supabase/dedicated-setup.py.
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
  res.status(201).json({ ok: true });
});

export default router;
