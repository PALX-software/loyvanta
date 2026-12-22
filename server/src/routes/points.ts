import { Router } from "express";
import { z } from "zod";
import { AuthedRequest, requireRole } from "../middleware/auth";
import { distanceMeters } from "../lib/geo";
import { awardPoints, awardPointsInTx, BalanceLimitError } from "../lib/points";
import { prisma } from "../lib/prisma";

const router = Router();

const CHECKIN_BASE_POINTS = 10;
const CHECKIN_COOLDOWN_MINUTES = 30;
const CHECKIN_DESCRIPTION = "Check-in por ubicación";

const checkinSchema = z.object({
  latitude: z.number().finite().min(-90).max(90),
  longitude: z.number().finite().min(-180).max(180),
});

// Awards points for a real, in-person visit confirmed via device geolocation.
router.post("/checkin", requireRole("user"), async (req: AuthedRequest, res) => {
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

  const userId = req.userId as string;
  const storeId = nearest.store.id;
  const earned = Math.round(CHECKIN_BASE_POINTS * nearest.store.pointsPerUnit);
  // Serialize check-ins per member and store so the cooldown check and the credit
  // are atomic: concurrent requests wait here and then see the committed check-in.
  let awarded: Awaited<ReturnType<typeof awardPointsInTx>> | null;
  try {
    awarded = await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('checkin'), hashtext(${userId + ":" + storeId}))`;
      const cooldownStart = new Date(Date.now() - CHECKIN_COOLDOWN_MINUTES * 60 * 1000);
      const recentCheckin = await tx.pointsTransaction.findFirst({
        where: { userId, storeId, description: CHECKIN_DESCRIPTION, createdAt: { gte: cooldownStart } },
        select: { id: true },
      });
      if (recentCheckin) return null;
      return awardPointsInTx(tx, userId, earned, CHECKIN_DESCRIPTION, { storeId });
    });
  } catch (err) {
    if (err instanceof BalanceLimitError) {
      return res.status(409).json({ error: "El saldo excedería el límite permitido" });
    }
    throw err;
  }

  if (!awarded) {
    return res.json({
      checkedIn: false,
      reason: "COOLDOWN",
      nearestStore: { name: nearest.store.name, distanceMeters: Math.round(nearest.distance) },
    });
  }
  const { points: newPoints, tier: newTier } = awarded;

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
  amount: z.number().finite().positive().max(100000),
});

// Demo-only: lets a member award themselves points, simulating a checkout scan.
// Disabled unless ALLOW_SELF_SCAN=true, because any member could mint arbitrary points.
// Real purchases are registered by the store via POST /retailer/points/award.
router.post("/scan", requireRole("user"), async (req: AuthedRequest, res) => {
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

  let result;
  try {
    result = await awardPoints(req.userId as string, earned, "Compra en tienda", { storeId, purchase: true });
  } catch (err) {
    if (err instanceof BalanceLimitError) {
      return res.status(409).json({ error: "El saldo excedería el límite permitido" });
    }
    throw err;
  }
  const { points: newPoints, tier: newTier, pointsEarned } = result;

  res.json({ pointsEarned, totalPoints: newPoints, tier: newTier });
});

export default router;
