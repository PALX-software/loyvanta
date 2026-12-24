import { Router } from "express";
import { z } from "zod";
import { validationErrorBody } from "../lib/validationError";
import { AuthedRequest, requireRole } from "../middleware/auth";
import { plazaDayStart } from "../lib/fraud";
import { distanceMeters } from "../lib/geo";
import { awardPointsInTx, BalanceLimitError } from "../lib/points";
import { ClosedAccountError } from "../lib/memberAccount";
import { prisma } from "../lib/prisma";
import { plazaOf, scoped } from "../lib/tenant";

const router = Router();

const CHECKIN_BASE_POINTS = 10;
const CHECKIN_COOLDOWN_MINUTES = 30;
// The phone reports its own location, so a script can fake it: at most these check-ins per
// member and day, adding up every store.
const checkinsPerDay = () => {
  const value = Number(process.env.CHECKIN_DAILY_LIMIT);
  return Number.isSafeInteger(value) && value > 0 ? value : 6;
};
const CHECKIN_DESCRIPTION = "Check-in por ubicación";

const checkinSchema = z.object({
  latitude: z.number().finite().min(-90).max(90),
  longitude: z.number().finite().min(-180).max(180),
});

// Awards points for a real, in-person visit confirmed via device geolocation.
router.post("/checkin", requireRole("user"), async (req: AuthedRequest, res) => {
  const parsed = checkinSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json(validationErrorBody(parsed.error));
  const { latitude, longitude } = parsed.data;

  // Only the stores of the member's plaza count for a check-in.
  const stores = await scoped(req).store.findMany({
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
  const plazaId = plazaOf(req);
  const storeId = nearest.store.id;
  const earned = Math.round(CHECKIN_BASE_POINTS * nearest.store.pointsPerUnit);
  // Serialize check-ins per member so the cooldown and daily checks and the credit
  // are atomic: concurrent requests wait here and then see the committed check-in.
  let awarded: Awaited<ReturnType<typeof awardPointsInTx>> | "COOLDOWN" | "DAILY_LIMIT";
  try {
    awarded = await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('checkin'), hashtext(${userId}))`;
      const cooldownStart = new Date(Date.now() - CHECKIN_COOLDOWN_MINUTES * 60 * 1000);
      const recentCheckin = await tx.pointsTransaction.findFirst({
        where: { plazaId, userId, storeId, description: CHECKIN_DESCRIPTION, createdAt: { gte: cooldownStart } },
        select: { id: true },
      });
      if (recentCheckin) return "COOLDOWN" as const;
      const today = await tx.pointsTransaction.count({
        where: { plazaId, userId, description: CHECKIN_DESCRIPTION, createdAt: { gte: plazaDayStart() } },
      });
      if (today >= checkinsPerDay()) return "DAILY_LIMIT" as const;
      return awardPointsInTx(tx, plazaId, userId, earned, CHECKIN_DESCRIPTION, { storeId });
    });
  } catch (err) {
    if (err instanceof ClosedAccountError) return res.status(401).json({ error: "Tu sesión terminó. Vuelve a iniciar sesión." });
    if (err instanceof BalanceLimitError) {
      return res.status(409).json({ error: "El saldo excedería el límite permitido", code: "BALANCE_LIMIT" });
    }
    throw err;
  }

  if (typeof awarded === "string") {
    return res.json({
      checkedIn: false,
      reason: awarded,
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

export default router;
