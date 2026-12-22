import { Router } from "express";
import { z } from "zod";
import { AuthedRequest, requireAuth } from "../middleware/auth";
import { distanceMeters } from "../lib/geo";
import { awardPoints } from "../lib/points";
import { prisma } from "../lib/prisma";

const router = Router();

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
    { storeId: nearest.store.id }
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

// Demo-only: lets a member award themselves points, simulating a checkout scan.
// Disabled unless ALLOW_SELF_SCAN=true, because any member could mint arbitrary points.
// Real purchases are registered by the store via POST /retailer/points/award.
router.post("/scan", requireAuth, async (req: AuthedRequest, res) => {
  if (process.env.NODE_ENV === "production" || process.env.ALLOW_SELF_SCAN !== "true") {
    return res.status(403).json({
      error: "Los puntos por compra se registran en la caja de la tienda mostrando tu código de miembro.",
    });
  }
  const parsed = scanSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.flatten() });
  }
  const { storeId, amount } = parsed.data;
  const earned = Math.round(amount);

  const { points: newPoints, tier: newTier, pointsEarned } = await awardPoints(
    req.userId as string,
    earned,
    "Compra en tienda",
    { storeId, purchase: true }
  );

  res.json({ pointsEarned, totalPoints: newPoints, tier: newTier });
});

export default router;
