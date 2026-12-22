import { Router } from "express";
import { isEliteNow } from "../lib/elite";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { AuthedRequest, requireRole } from "../middleware/auth";
import { prisma } from "../lib/prisma";
import { nextTierInfo, tierForPoints } from "../lib/tiers";
import { Tier } from "../types";

const router = Router();
router.use(requireRole("user"));
const POINTS_VALIDITY_DAYS = 365;
const EXPIRY_WARNING_DAYS = 30;

router.get("/", async (req: AuthedRequest, res) => {
  const userId = req.userId as string;
  const [user, userCoupons, oldestEarn] = await prisma.$transaction([
    prisma.user.findUniqueOrThrow({ where: { id: userId } }),
    prisma.userCoupon.findMany({
      where: { userId, status: "ACTIVE", coupon: { expiresAt: { gt: new Date() } } },
      include: { coupon: { include: { store: true } } },
      orderBy: { coupon: { expiresAt: "asc" } },
    }),
    prisma.pointsTransaction.findFirst({
      where: { userId, type: "EARN" },
      orderBy: { createdAt: "asc" },
    }),
  ], { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });

  const { nextTier, pointsToNext } = nextTierInfo(user.points, user.tier as Tier);
  let expiringPoints: number | null = null;
  let expiringInDays: number | null = null;
  if (oldestEarn) {
    const ageDays = Math.floor((Date.now() - oldestEarn.createdAt.getTime()) / (1000 * 60 * 60 * 24));
    const daysUntilExpiry = POINTS_VALIDITY_DAYS - ageDays;
    if (daysUntilExpiry <= EXPIRY_WARNING_DAYS && daysUntilExpiry > 0 && oldestEarn.amount <= user.points) {
      expiringPoints = oldestEarn.amount;
      expiringInDays = daysUntilExpiry;
    }
  }

  res.json({
    memberCode: user.memberCode,
    name: user.name,
    tier: user.tier,
    points: user.points,
    nextTier,
    pointsToNext: Math.max(pointsToNext, 0),
    validUntil: user.validUntil,
    expiringPoints,
    expiringInDays,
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

router.get("/rewards", async (req: AuthedRequest, res) => {
  const userId = req.userId as string;
  const [user, rewards] = await prisma.$transaction([
    prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { points: true } }),
    prisma.coupon.findMany({
      where: { ...availableReward(), userCoupons: { none: { userId } } },
      include: { store: { select: { name: true } } },
      orderBy: [{ pointsCost: "asc" }, { id: "asc" }],
      take: 5,
    }),
  ], { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });

  res.json(
    rewards.map((r) => ({
      id: r.id,
      title: r.title,
      description: r.description,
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
  const { couponId } = req.params;

  try {
    const result = await prisma.$transaction(async (tx) => {
      const reward = await tx.coupon.findFirst({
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

      // PostgreSQL rechecks the balance after waiting for concurrent debits.
      const debit = await tx.user.updateMany({
        where: { id: userId, points: { gte: cost } },
        data: { points: { decrement: cost } },
      });
      if (!debit.count) {
        return { error: "No tienes suficientes puntos para esta recompensa.", status: 409 } as const;
      }

      // The unique (userId, couponId) constraint rolls back a duplicate debit.
      const issued = await tx.userCoupon.create({ data: { userId, couponId } });
      await tx.pointsTransaction.create({
        data: { userId, amount: -cost, type: "REDEEM", storeId: reward.storeId, description: `Canje: ${reward.title}` },
      });
      const user = await tx.user.findUniqueOrThrow({
        where: { id: userId }, select: { points: true, tier: true },
      });
      const tier = tierForPoints(user.points);
      if (tier !== user.tier) await tx.user.update({ where: { id: userId }, data: { tier } });
      // The debit may have waited for another transaction. Recheck at issuance
      // and throw so the debit, ledger entry and assignment roll back together.
      const current = await tx.coupon.findFirst({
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
      return res.status(409).json({ error: "La recompensa cambió o venció. Actualiza el catálogo." });
    }
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
      return res.status(409).json({ error: "Ya obtuviste esta recompensa. Revisa tus cupones." });
    }
    throw err;
  }
});

router.get("/history", async (req: AuthedRequest, res) => {
  const transactions = await prisma.pointsTransaction.findMany({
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
