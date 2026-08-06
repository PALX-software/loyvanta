import { Router } from "express";
import { AuthedRequest, requireAuth } from "../middleware/auth";
import { prisma } from "../lib/prisma";
import { nextTierInfo } from "../lib/tiers";
import { Tier } from "../types";

const router = Router();
const POINTS_VALIDITY_DAYS = 365;
const EXPIRY_WARNING_DAYS = 30;

router.get("/", requireAuth, async (req: AuthedRequest, res) => {
  const user = await prisma.user.findUniqueOrThrow({ where: { id: req.userId } });

  const userCoupons = await prisma.userCoupon.findMany({
    where: { userId: user.id, status: "ACTIVE" },
    include: { coupon: { include: { store: true } } },
    orderBy: { coupon: { expiresAt: "asc" } },
  });

  const { nextTier, pointsToNext } = nextTierInfo(user.points, user.tier as Tier);

  const oldestEarn = await prisma.pointsTransaction.findFirst({
    where: { userId: user.id, type: "EARN" },
    orderBy: { createdAt: "asc" },
  });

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
    isElite: user.subscriptionStatus === "ACTIVE",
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

router.get("/rewards", requireAuth, async (req: AuthedRequest, res) => {
  const user = await prisma.user.findUniqueOrThrow({ where: { id: req.userId } });

  const owned = await prisma.userCoupon.findMany({
    where: { userId: user.id },
    select: { couponId: true },
  });
  const ownedIds = owned.map((o) => o.couponId);

  const rewards = await prisma.coupon.findMany({
    where: { pointsCost: { not: null }, id: { notIn: ownedIds } },
    orderBy: { pointsCost: "asc" },
    take: 5,
  });

  res.json(
    rewards.map((r) => ({
      id: r.id,
      title: r.title,
      description: r.description,
      pointsCost: r.pointsCost as number,
      pointsToUnlock: Math.max((r.pointsCost as number) - user.points, 0),
      unlocked: user.points >= (r.pointsCost as number),
    }))
  );
});

router.get("/history", requireAuth, async (req: AuthedRequest, res) => {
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
      createdAt: t.createdAt,
    }))
  );
});

export default router;
