import { Router } from "express";
import { isEliteNow } from "../lib/elite";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { AuthedRequest, requireRole } from "../middleware/auth";
import { plazaOf, scoped } from "../lib/tenant";
import { availablePromotion, openCampaign, PROMOTION_PREFIX, tiersFrom } from "../lib/campaigns";
import { nextTierInfo, tierForPoints } from "../lib/tiers";
import { Tier } from "../types";

const router = Router();
router.use(requireRole("user"));

router.get("/", async (req: AuthedRequest, res) => {
  const userId = req.userId as string;
  const db = scoped(req);
  const [user, userCoupons] = await db.$transaction([
    db.user.findUniqueOrThrow({ where: { id: userId } }),
    db.userCoupon.findMany({
      where: { userId, status: "ACTIVE", coupon: { expiresAt: { gt: new Date() } } },
      include: { coupon: { include: { store: true } } },
      orderBy: { coupon: { expiresAt: "asc" } },
    }),
  ], { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });

  const { nextTier, pointsToNext } = nextTierInfo(user.points, user.tier as Tier);

  res.json({
    memberCode: user.memberCode,
    name: user.name,
    tier: user.tier,
    points: user.points,
    nextTier,
    pointsToNext: Math.max(pointsToNext, 0),
    memberSince: user.memberSince,
    // The membership does not expire: validUntil is no longer shown and stays only for
    // app versions that still read it.
    validUntil: user.validUntil,
    // Points have no expiry process: no "points about to expire" warning. The fields stay
    // (always null) for app versions that still read them.
    expiringPoints: null,
    expiringInDays: null,
    isElite: isEliteNow(user),
    activeCoupons: userCoupons.map((uc) => ({
      id: uc.id,
      couponId: uc.coupon.id,
      title: uc.coupon.title,
      description: uc.coupon.description,
      type: uc.coupon.type,
      value: uc.coupon.value,
      store: uc.coupon.store?.name ?? null,
      expiresAt: uc.coupon.expiresAt,
    })),
  });
});

function availableReward(): Prisma.CouponWhereInput {
  return {
    pointsCost: { gt: 0 },
    expiresAt: { gt: new Date() },
    OR: [{ storeId: null }, { store: { active: true } }],
  };
}

// A retailer's promotion is offered in the same catalog under "promo_<id>". Claiming it issues
// a coupon with that id (created by the first claim, without pointsCost so it is not a catalog
// reward itself), so the member uses it like any other coupon and can claim it only once.
// Separate limits: many cheap promotions never push the plaza's own rewards out of the catalog.
export const COUPON_REWARDS_LIMIT = 50;
const PROMOTION_REWARDS_LIMIT = 100;

router.get("/rewards", async (req: AuthedRequest, res) => {
  const userId = req.userId as string;
  const db = scoped(req);
  // Only the rewards of the member's plaza: coupons (plaza-wide or of one store) and retailers' promotions.
  const user = await db.user.findUniqueOrThrow({ where: { id: userId }, select: { points: true, tier: true } });
  const now = new Date();
  const [coupons, promotions] = await db.$transaction([
    db.coupon.findMany({
      where: { ...availableReward(), userCoupons: { none: { userId } } },
      include: { store: { select: { name: true } } },
      orderBy: [{ pointsCost: "asc" }, { id: "asc" }],
      take: COUPON_REWARDS_LIMIT,
    }),
    db.promotion.findMany({
      where: { ...availablePromotion(user.tier as Tier), redemptions: { none: { userId } } },
      include: {
        store: { select: { name: true } },
        // The plaza's campaign it takes part in, only while that campaign is on.
        invitations: {
          where: { status: "JOINED", campaign: { ...openCampaign(now), startsAt: { lte: now } } },
          select: { campaign: { select: { id: true, name: true, description: true, endsAt: true } } },
          orderBy: { campaign: { endsAt: "asc" } },
          take: 1,
        },
      },
      orderBy: [{ pointsCost: "asc" }, { id: "asc" }],
      take: PROMOTION_REWARDS_LIMIT,
    }),
  ], { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });

  const rewards = [...coupons, ...promotions.map((p) => ({ ...p, id: PROMOTION_PREFIX + p.id }))]
    .sort((a, b) => (a.pointsCost as number) - (b.pointsCost as number));
  res.json(
    rewards.map((r) => ({
      id: r.id,
      title: r.title,
      description: r.description,
      // What the member gets ("20%", "1 café"); old promotions only have a description.
      value: r.value,
      campaign: "invitations" in r ? r.invitations[0]?.campaign ?? null : null,
      expiresAt: r.expiresAt,
      store: r.store?.name ?? null,
      pointsCost: r.pointsCost as number,
      pointsToUnlock: Math.max((r.pointsCost as number) - user.points, 0),
      unlocked: user.points >= (r.pointsCost as number),
    }))
  );
});

class RewardChangedError extends Error {}

const claimSchema = z.object({ pointsCost: z.number().int().positive() }).strict();

router.post("/rewards/:couponId/claim", async (req: AuthedRequest, res) => {
  const parsed = claimSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Confirma el costo de la recompensa en puntos." });
  const userId = req.userId as string;
  const plazaId = plazaOf(req);
  const { couponId } = req.params;
  const promotionId = couponId.startsWith(PROMOTION_PREFIX) ? couponId.slice(PROMOTION_PREFIX.length) : null;

  try {
    // scoped(req): a coupon of another plaza is "no longer available" (404).
    const result = await scoped(req).$transaction(async (tx) => {
      const promotion = promotionId
        ? await tx.promotion.findFirst({ where: { id: promotionId, ...availablePromotion() } })
        : null;
      const reward = promotionId
        ? promotion
        : await tx.coupon.findFirst({
            where: { id: couponId, ...availableReward() },
            select: { pointsCost: true, title: true, storeId: true },
          });
      if (!reward?.pointsCost) {
        return { error: "Esta recompensa ya no está disponible.", status: 404 } as const;
      }
      const cost = reward.pointsCost;
      if (cost !== parsed.data.pointsCost) {
        return { error: "El costo cambió. Actualiza el catálogo antes de confirmar.", status: 409 } as const;
      }

      // PostgreSQL rechecks the balance and the level after waiting for concurrent debits.
      const debit = await tx.user.updateMany({
        where: { id: userId, points: { gte: cost }, ...(promotion && { tier: { in: tiersFrom(promotion.minTier) } }) },
        data: { points: { decrement: cost } },
      });
      if (!debit.count) {
        const member = promotion?.minTier && (await tx.user.findUniqueOrThrow({ where: { id: userId }, select: { tier: true } }));
        if (member && !tiersFrom(promotion.minTier).includes(member.tier as Tier)) {
          return { error: "Esta recompensa es para socios de un nivel más alto.", status: 409 } as const;
        }
        return { error: "No tienes suficientes puntos para esta recompensa.", status: 409 } as const;
      }

      if (promotion) {
        // Takes one coupon of the promotion only if it is still offered as the member saw it and
        // below its limit. The row stays locked until commit: neither the limit nor the retailer's
        // edits can slip in between, and any failure below gives the coupon and the points back.
        const taken = await tx.promotion.updateMany({
          where: {
            ...availablePromotion(), id: promotion.id, pointsCost: cost, title: promotion.title, description: promotion.description,
            type: promotion.type, value: promotion.value, minTier: promotion.minTier, expiresAt: promotion.expiresAt,
          },
          data: { claimed: { increment: 1 } },
        });
        if (!taken.count) throw new RewardChangedError();
        // ON CONFLICT DO NOTHING: simultaneous first claims by several members share the coupon.
        await tx.coupon.createMany({
          data: [{
            id: couponId, plazaId, storeId: promotion.storeId, title: promotion.title, description: promotion.description,
            type: promotion.type, value: promotion.value ?? "Promoción", expiresAt: promotion.expiresAt,
          }],
          skipDuplicates: true,
        });
      }
      // The unique (userId, couponId) constraint rolls back a duplicate debit.
      const issued = await tx.userCoupon.create({ data: { plazaId, userId, couponId } });
      if (promotion) await tx.promotionRedemption.create({ data: { plazaId, promotionId: promotion.id, userId } });
      await tx.pointsTransaction.create({
        data: { plazaId, userId, amount: -cost, type: "REDEEM", storeId: reward.storeId, description: `Canje: ${reward.title}` },
      });
      const user = await tx.user.findUniqueOrThrow({
        where: { id: userId }, select: { points: true, tier: true },
      });
      const tier = tierForPoints(user.points);
      if (tier !== user.tier) await tx.user.update({ where: { id: userId }, data: { tier } });
      // The debit may have waited for another transaction. Recheck at issuance
      // and throw so the debit, ledger entry and assignment roll back together.
      const current = promotion
        ? true // checked above, with its row locked since then
        : await tx.coupon.findFirst({
            where: { ...availableReward(), id: couponId, pointsCost: cost, storeId: reward.storeId },
            select: { id: true },
          });
      if (!current) throw new RewardChangedError();
      return { status: 201, body: { id: issued.id, couponId, points: user.points, tier } } as const;
    });
    if (result.status !== 201) return res.status(result.status).json({ error: result.error });
    return res.status(201).json(result.body);
  } catch (err) {
    if (err instanceof RewardChangedError) {
      return res.status(409).json({ error: "La recompensa cambió, se agotó o venció. Actualiza el catálogo." });
    }
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
      return res.status(409).json({ error: "Ya obtuviste esta recompensa. Revisa tus cupones." });
    }
    throw err;
  }
});

router.get("/history", async (req: AuthedRequest, res) => {
  const transactions = await scoped(req).pointsTransaction.findMany({
    where: { userId: req.userId },
    include: { store: true },
    orderBy: { createdAt: "desc" },
    take: 20,
  });

  res.json(
    transactions.map((t) => ({
      id: t.id,
      amount: t.amount,
      type: t.type,
      description: t.description,
      store: t.store?.name ?? null,
      amountSpent: t.amountSpent,
      multiplier: t.multiplier,
      createdAt: t.createdAt,
    }))
  );
});

export default router;
