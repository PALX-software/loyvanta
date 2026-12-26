import { Prisma } from "@prisma/client";
import { z } from "zod";
import { Tier } from "../types";
import { expiresAtSchema } from "./expiry";
import { PLAZA_TIME_ZONE } from "./fraud";
import { prisma } from "./prisma";
import { TenantClient } from "./tenant";

/** Coupons issued by a retailer's promotion have this id: "promo_<promotion id>". */
export const PROMOTION_PREFIX = "promo_";

const DAY_MS = 24 * 60 * 60 * 1000;

// ---------- Retailer promotions ----------

/** Member levels that can get a promotion restricted to `minTier`. */
export function tiersFrom(minTier: string | null): Tier[] {
  if (minTier === "PLATINUM") return ["PLATINUM"];
  if (minTier === "GOLD") return ["GOLD", "PLATINUM"];
  return ["SILVER", "GOLD", "PLATINUM"];
}

/** Promotions a member can get right now (of any level unless `tier` is given). */
export function availablePromotion(tier?: Tier): Prisma.PromotionWhereInput {
  const now = new Date();
  const allowed = tier && (["GOLD", "PLATINUM"] as const).filter((min) => tiersFrom(min).includes(tier));
  return {
    active: true,
    draft: false,
    endedAt: null,
    pointsCost: { gt: 0 },
    startsAt: { lte: now },
    expiresAt: { gt: now },
    store: { active: true },
    AND: [
      { OR: [{ maxClaims: null }, { claimed: { lt: prisma.promotion.fields.maxClaims } }] },
      ...(allowed ? [{ OR: [{ minTier: null }, { minTier: { in: [...allowed] } }] }] : []),
    ],
  };
}

export type PromotionStatus = "DRAFT" | "SCHEDULED" | "ACTIVE" | "SOLD_OUT" | "PAUSED" | "ENDED";

export function promotionStatus(
  p: { draft: boolean; endedAt: Date | null; expiresAt: Date; active: boolean; startsAt: Date; maxClaims: number | null; claimed: number },
  now = new Date()
): PromotionStatus {
  if (p.draft) return "DRAFT";
  if (p.endedAt || p.expiresAt <= now) return "ENDED";
  if (!p.active) return "PAUSED";
  if (p.startsAt > now) return "SCHEDULED";
  if (p.maxClaims !== null && p.claimed >= p.maxClaims) return "SOLD_OUT";
  return "ACTIVE";
}

/** A start date: any valid date. Routes decide whether it can be in the past. */
const dateSchema = z.string().refine((value) => {
  const time = new Date(value).getTime();
  return Number.isFinite(time) && time > 0 && time < Date.UTC(10000, 0, 1);
}, "Escribe una fecha válida");

/** PostgreSQL text cannot hold the NUL character. */
const text = (min: number, max: number) => z.string().trim().min(min).max(max).refine((v) => !v.includes("\0"), "Quita los caracteres no válidos");

const maxClaimsSchema = z.number().int().positive().max(1_000_000);

export const promotionSchema = z
  .object({
    title: text(2, 120),
    description: text(2, 500),
    type: z.enum(["DISCOUNT", "CASHBACK", "PERK"]).default("PERK"),
    value: text(1, 40).nullable().optional(),
    pointsCost: z.number().int().positive().max(1_000_000),
    maxClaims: maxClaimsSchema.nullable().optional(),
    minTier: z.enum(["GOLD", "PLATINUM"]).nullable().optional(),
    // Without a start date it starts when it is published.
    startsAt: dateSchema.optional(),
    expiresAt: expiresAtSchema,
    draft: z.boolean().default(false),
  })
  .refine((p) => !p.startsAt || new Date(p.startsAt) < new Date(p.expiresAt), {
    message: "La fecha en que termina debe ser posterior a la de inicio",
    path: ["expiresAt"],
  });

export const promotionChangeSchema = z
  .object({ active: z.boolean().optional(), maxClaims: maxClaimsSchema.nullable().optional() })
  .strict()
  .refine((v) => (v.active === undefined) !== (v.maxClaims === undefined), "Indica un solo cambio");

/** New dates cannot start before today, with slack for time zones and forms left open past midnight. */
export const startsTooEarly = (startsAt: Date, current?: Date) =>
  startsAt.getTime() !== current?.getTime() && startsAt.getTime() < Date.now() - 2 * DAY_MS;

export function promotionBody(p: Prisma.PromotionGetPayload<object>) {
  return {
    id: p.id,
    title: p.title,
    description: p.description,
    type: p.type,
    value: p.value,
    pointsCost: p.pointsCost,
    active: p.active,
    startsAt: p.startsAt,
    expiresAt: p.expiresAt,
    maxClaims: p.maxClaims,
    minTier: p.minTier,
    status: promotionStatus(p),
    // Coupons obtained by members. Kept under its first name too, for the screens that read it.
    claimed: p.claimed,
    redemptions: p.claimed,
  };
}

/** Coupons of each promotion already used at the till, by promotion id. */
export async function usedCoupons(db: TenantClient, promotionIds: string[]) {
  const rows = await db.userCoupon.groupBy({
    by: ["couponId"],
    where: { couponId: { in: promotionIds.map((id) => PROMOTION_PREFIX + id) }, status: "REDEEMED" },
    _count: true,
  });
  return new Map(rows.map((r) => [r.couponId.slice(PROMOTION_PREFIX.length), r._count]));
}

const WEEKS_SHOWN = 8;
/** Days between the plaza's calendar dates of two instants. */
const plazaDay = (date: Date) => Date.parse(new Intl.DateTimeFormat("en-CA", { timeZone: PLAZA_TIME_ZONE }).format(date));

export async function promotionResults(db: TenantClient, plazaId: string, p: Prisma.PromotionGetPayload<object>, now = new Date()) {
  const couponId = PROMOTION_PREFIX + p.id;
  const [byStatus, byTier, byWeek] = await Promise.all([
    db.userCoupon.groupBy({ by: ["status"], where: { couponId }, _count: true }),
    // Raw SQL is not scoped: the plaza is filtered by hand.
    prisma.$queryRaw<{ tier: Tier; total: number }[]>`
      SELECT u."tier", count(*)::int AS total FROM "UserCoupon" c JOIN "User" u ON u."id" = c."userId"
      WHERE c."couponId" = ${couponId} AND c."plazaId" = ${plazaId} AND u."plazaId" = ${plazaId}
      GROUP BY u."tier"`,
    prisma.$queryRaw<{ week: number; total: number }[]>`
      SELECT greatest(0, (("assignedAt" AT TIME ZONE 'UTC' AT TIME ZONE ${PLAZA_TIME_ZONE})::date
                       - (${p.startsAt}::timestamp AT TIME ZONE 'UTC' AT TIME ZONE ${PLAZA_TIME_ZONE})::date) / 7) AS week,
             count(*)::int AS total
      FROM "UserCoupon" WHERE "couponId" = ${couponId} AND "plazaId" = ${plazaId}
      GROUP BY 1`,
  ]);
  const count = (status: string) => byStatus.find((r) => r.status === status)?._count ?? 0;
  const obtained = byStatus.reduce((sum, r) => sum + r._count, 0);

  // Weeks are counted from the day it starts; the last one is cut at today or at its end.
  const first = plazaDay(p.startsAt);
  const last = plazaDay(new Date(Math.min(now.getTime(), p.expiresAt.getTime(), p.endedAt?.getTime() ?? Infinity)));
  const lastWeek = Math.floor((last - first) / (7 * DAY_MS));
  const weeks = [];
  for (let week = Math.max(0, lastWeek - WEEKS_SHOWN + 1); week <= lastWeek; week++) {
    const from = first + week * 7 * DAY_MS;
    weeks.push({
      from: new Date(from).toISOString().slice(0, 10),
      to: new Date(Math.min(from + 6 * DAY_MS, last)).toISOString().slice(0, 10),
      obtained: byWeek.find((r) => r.week === week)?.total ?? 0,
    });
  }

  return {
    obtained,
    used: count("REDEEMED"),
    toUse: p.expiresAt > now ? count("ACTIVE") : 0,
    pointsRedeemed: obtained * p.pointsCost,
    byTier: (["SILVER", "GOLD", "PLATINUM"] as Tier[]).map((tier) => ({ tier, obtained: byTier.find((r) => r.tier === tier)?.total ?? 0 })),
    weeks,
  };
}

// ---------- Plaza campaigns ----------

export type CampaignStatus = "DRAFT" | "SCHEDULED" | "ACTIVE" | "ENDED";

export function campaignStatus(c: { draft: boolean; endedAt: Date | null; startsAt: Date; endsAt: Date }, now = new Date()): CampaignStatus {
  if (c.draft) return "DRAFT";
  if (c.endedAt || c.endsAt <= now) return "ENDED";
  return c.startsAt > now ? "SCHEDULED" : "ACTIVE";
}

/** Campaigns the retailers can still answer: sent and not over. */
export function openCampaign(now = new Date()): Prisma.PlazaCampaignWhereInput {
  return { draft: false, endedAt: null, endsAt: { gt: now } };
}

const campaignFields = {
  name: text(2, 80),
  description: text(2, 300),
  request: text(2, 500),
  respondBy: dateSchema,
  storeIds: z.array(z.string().min(1).max(64)).max(1000).transform((ids) => [...new Set(ids)]),
};

export const campaignSchema = z
  .object({ ...campaignFields, startsAt: dateSchema, endsAt: expiresAtSchema, draft: z.boolean() })
  .strict()
  .refine((c) => new Date(c.startsAt) < new Date(c.endsAt), { message: "La fecha en que termina debe ser posterior a la de inicio", path: ["endsAt"] })
  .refine((c) => new Date(c.respondBy) <= new Date(c.endsAt), { message: "La fecha para responder debe ser antes de que termine la campaña", path: ["respondBy"] })
  .refine((c) => c.draft || c.storeIds.length > 0, { message: "Elige al menos un local", path: ["storeIds"] });

/** Once sent, the dates stay as the retailers accepted them; more stores can be invited. */
export const sentCampaignSchema = z.object(campaignFields).partial().strict();

export interface CampaignResults { campaignId: string; storeId: string; obtained: number; used: number; points: number }

/**
 * Coupons of the joined promotions obtained while the campaign was on: one row per campaign, store
 * and promotion (a store has more than one when it replaced a promotion that ended).
 * A promotion that started earlier or ends later only counts what happened within its dates.
 */
export function campaignResults(plazaId: string, campaignId?: string) {
  return prisma.$queryRaw<CampaignResults[]>`
    SELECT i."campaignId", i."storeId", count(uc."id")::int AS obtained,
           (count(uc."id") FILTER (WHERE uc."status" = 'REDEEMED'))::int AS used,
           (count(uc."id") * p."pointsCost")::float8 AS points
    FROM "CampaignInvitation" i
    JOIN "PlazaCampaign" c ON c."id" = i."campaignId" AND c."plazaId" = i."plazaId"
    JOIN "Promotion" p ON (p."id" = i."promotionId" OR p."id" = ANY(i."previousPromotionIds")) AND p."plazaId" = i."plazaId"
    JOIN "UserCoupon" uc ON uc."couponId" = ${PROMOTION_PREFIX} || p."id" AND uc."plazaId" = i."plazaId"
      AND uc."assignedAt" >= c."startsAt" AND uc."assignedAt" <= LEAST(c."endsAt", COALESCE(c."endedAt", c."endsAt"))
    WHERE i."plazaId" = ${plazaId} AND i."status" = 'JOINED' AND (${campaignId ?? null}::text IS NULL OR c."id" = ${campaignId ?? null})
    GROUP BY i."campaignId", i."storeId", p."id", p."pointsCost"`;
}
