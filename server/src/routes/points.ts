import { Router } from "express";
import { z } from "zod";
import { AuthedRequest, requireAuth } from "../middleware/auth";
import { distanceMeters } from "../lib/geo";
import { prisma } from "../lib/prisma";
import { tierForPoints } from "../lib/tiers";

const router = Router();

// Adds points atomically (safe under concurrent requests) and keeps the tier in sync.
async function awardPoints(userId: string, amount: number, description: string, storeId?: string) {
  return prisma.$transaction(async (tx) => {
    await tx.pointsTransaction.create({
      data: { userId, amount, type: "EARN", description, storeId },
    });
    const user = await tx.user.update({
      where: { id: userId },
      data: { points: { increment: amount } },
    });
    const tier = tierForPoints(user.points);
    if (tier !== user.tier) {
      await tx.user.update({ where: { id: userId }, data: { tier } });
    }
    return { points: user.points, tier };
  });
}

const CHECKIN_BASE_POINTS = 10;
const CHECKIN_COOLDOWN_MINUTES = 30;

const checkinSchema = z.object({
  latitude: z.number(),
  longitude: z.number(),
});

// Awards points for a real, in-person visit confirmed via device geolocation.
router.post("/checkin", requireAuth, async (req: AuthedRequest, res) => {
  const parsed = checkinSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.flatten() });
  const { latitude, longitude } = parsed.data;

  const stores = await prisma.store.findMany({
    where: { active: true, latitude: { not: null }, longitude: { not: null } },
  });

  if (stores.length === 0) {
    return res.json({ checkedIn: false, reason: "NO_STORES_WITH_LOCATION" });
  }

  const ranked = stores
    .map((s) => ({
      store: s,
      distance: distanceMeters(latitude, longitude, s.latitude as number, s.longitude as number),
    }))
    .sort((a, b) => a.distance - b.distance);

  const nearest = ranked[0];

  if (nearest.distance > nearest.store.checkInRadiusM) {
    return res.json({
      checkedIn: false,
      reason: "OUT_OF_RANGE",
      nearestStore: { name: nearest.store.name, distanceMeters: Math.round(nearest.distance) },
    });
  }

  const cooldownStart = new Date(Date.now() - CHECKIN_COOLDOWN_MINUTES * 60 * 1000);
  const recentCheckin = await prisma.pointsTransaction.findFirst({
    where: {
      userId: req.userId,
      storeId: nearest.store.id,
      description: "Check-in por ubicación",
      createdAt: { gte: cooldownStart },
    },
  });

  if (recentCheckin) {
    return res.json({
      checkedIn: false,
      reason: "COOLDOWN",
      nearestStore: { name: nearest.store.name, distanceMeters: Math.round(nearest.distance) },
    });
  }

  const earned = Math.round(CHECKIN_BASE_POINTS * nearest.store.pointsPerUnit);
  const { points: newPoints, tier: newTier } = await awardPoints(
    req.userId as string,
    earned,
    "Check-in por ubicación",
    nearest.store.id
  );

  res.json({
    checkedIn: true,
    store: { id: nearest.store.id, name: nearest.store.name },
    distanceMeters: Math.round(nearest.distance),
    pointsEarned: earned,
    totalPoints: newPoints,
    tier: newTier,
  });
});

const scanSchema = z.object({
  storeId: z.string().optional(),
  amount: z.number().positive(),
});

// Simulates earning points by scanning the membership QR code at checkout.
router.post("/scan", requireAuth, async (req: AuthedRequest, res) => {
  const parsed = scanSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.flatten() });
  }
  const { storeId, amount } = parsed.data;
  const earned = Math.round(amount);

  const { points: newPoints, tier: newTier } = await awardPoints(
    req.userId as string,
    earned,
    "Compra en tienda",
    storeId
  );

  res.json({ pointsEarned: earned, totalPoints: newPoints, tier: newTier });
});

export default router;
