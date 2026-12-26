import { Prisma } from "@prisma/client";
import bcrypt from "bcryptjs";
import { Router } from "express";
import { createRateLimiter } from "../assistant/rateLimit";
import { temporaryPassword } from "../lib/passwords";
import { z } from "zod";
import { stopRenewals } from "../lib/businessBilling";
import { validationErrorBody } from "../lib/validationError";
import { plazaWeekdayAndHour } from "../lib/fraud";
import { AuthedRequest, requireRole } from "../middleware/auth";
import { plazaOf, scoped } from "../lib/tenant";
import { OPEN_ACCOUNT } from "../lib/memberAccount";
import { promotionBody, usedCoupons } from "../lib/campaigns";
import { prisma } from "../lib/prisma";
import { resetRetailerPassword } from "../lib/platform";
import { expiresAtSchema } from "../lib/expiry";
import { COUPON_REWARDS_LIMIT } from "./wallet";
import { imageUrlSchema } from "../lib/imageStorage";

const router = Router();
router.use(requireRole("admin"));

const POINTS_PER_MXN = 10;
const pointsPerUnitSchema = z.number().finite().positive().max(10);
// Coordinates of the store, used by the member's check-in (routes/points.ts). Always both or none.
const coordinates = {
  latitude: z.number().finite().min(-90).max(90).nullable().optional(),
  longitude: z.number().finite().min(-180).max(180).nullable().optional(),
};
const bothCoordinates = (v: { latitude?: number | null; longitude?: number | null }) =>
  typeof v.latitude === typeof v.longitude && (v.latitude === null) === (v.longitude === null);
const COORDINATES_ERROR = { message: "Indica la latitud y la longitud", path: ["latitude"] };

// Every query below goes through scoped(req): only the admin's plaza is counted.
router.get("/metrics", async (req: AuthedRequest, res) => {
  const db = scoped(req);
  const [totalMembers, totalStores, activeStores, earnAgg, redeemAgg, storeGroups, earnTimestamps, pendingStores] =
    await Promise.all([
      db.user.count({ where: OPEN_ACCOUNT }),
      db.store.count(),
      db.store.count({ where: { active: true } }),
      db.pointsTransaction.aggregate({ where: { type: "EARN" }, _sum: { amount: true }, _count: true }),
      db.pointsTransaction.aggregate({ where: { type: "REDEEM" }, _sum: { amount: true }, _count: true }),
      db.pointsTransaction.groupBy({
        by: ["storeId"],
        where: { type: "EARN", storeId: { not: null } },
        _sum: { amount: true },
        _count: true,
      }),
      db.pointsTransaction.findMany({ where: { type: "EARN" }, select: { createdAt: true } }),
      db.store.findMany({ where: { active: false } }),
    ]);

  const totalVisits = earnAgg._count;
  const pointsIssued = earnAgg._sum.amount ?? 0;
  const pointsRedeemed = Math.abs(redeemAgg._sum.amount ?? 0);
  const conversionRate = pointsIssued > 0 ? pointsRedeemed / pointsIssued : 0;
  const occupancyRate = totalStores > 0 ? activeStores / totalStores : 0;
  const pointsValueMxn = Math.round(pointsIssued / POINTS_PER_MXN);

  const storeIds = storeGroups.map((g) => g.storeId).filter((id): id is string => !!id);
  const stores = await db.store.findMany({ where: { id: { in: storeIds } } });
  const storeById = new Map(stores.map((s) => [s.id, s]));

  const ranked = storeGroups
    .map((g) => ({
      storeId: g.storeId as string,
      name: g.storeId ? storeById.get(g.storeId)?.name ?? "Desconocido" : "Desconocido",
      category: g.storeId ? storeById.get(g.storeId)?.category ?? "" : "",
      location: g.storeId ? storeById.get(g.storeId)?.location ?? null : null,
      visits: g._count,
      pointsIssued: g._sum.amount ?? 0,
    }))
    .sort((a, b) => b.pointsIssued - a.pointsIssued);

  const maxPoints = ranked[0]?.pointsIssued ?? 1;
  const topStores = ranked.slice(0, 5).map((s) => ({
    ...s,
    engagement: Math.round((s.pointsIssued / maxPoints) * 1000) / 10,
  }));

  const lowestStore = ranked.length > 1 ? ranked[ranked.length - 1] : null;

  const hourCounts = new Array(24).fill(0);
  for (const t of earnTimestamps) {
    // Hour in the plaza's time zone, not the server's (Cloudflare runs in UTC).
    hourCounts[plazaWeekdayAndHour(t.createdAt).hour] += 1;
  }
  const hourlyTraffic = hourCounts.map((visits, hour) => ({ hour, visits }));

  res.json({
    totalMembers,
    totalStores,
    activeStores,
    occupancyRate,
    totalVisits,
    pointsIssued,
    pointsRedeemed,
    pointsValueMxn,
    conversionRate,
    topStores,
    lowestStore,
    pendingStores: pendingStores.map((s) => ({ id: s.id, name: s.name, category: s.category })),
    hourlyTraffic,
  });
});

router.get("/stores", async (req: AuthedRequest, res) => {
  const stores = await scoped(req).store.findMany({
    include: { retailer: { select: { id: true, name: true, email: true } } },
    orderBy: { name: "asc" },
  });
  res.json(stores);
});

const createStoreSchema = z.object({
  name: z.string().min(2),
  legalName: z.string().optional(),
  taxId: z.string().optional(),
  category: z.string().min(2),
  location: z.string().optional(),
  ...coordinates,
  logoUrl: imageUrlSchema,
  coverUrl: imageUrlSchema,
  independent: z.boolean().optional(),
  pointsPerUnit: pointsPerUnitSchema.optional(),
  // The retailer's password is generated here (temporaryPassword), shown once in the response
  // and must be changed on first sign-in; the client never chooses it.
  retailer: z
    .object({
      name: z.string().min(2),
      email: z.string().email(),
    })
    .optional(),
}).refine(bothCoordinates, COORDINATES_ERROR);

router.post("/stores", async (req: AuthedRequest, res) => {
  const parsed = createStoreSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json(validationErrorBody(parsed.error));
  const { name, legalName, taxId, category, location, latitude, longitude, logoUrl, coverUrl, independent, pointsPerUnit, retailer } =
    parsed.data;

  // Create the store and its retailer together so a taken e-mail leaves no orphan store.
  const password = retailer ? temporaryPassword() : null;
  const passwordHash = password ? await bcrypt.hash(password, 10) : null;
  let store;
  try {
    store = await scoped(req).$transaction(async (tx) => {
      const store = await tx.store.create({
        data: {
          name,
          legalName,
          taxId,
          category,
          location,
          latitude,
          longitude,
          logoUrl,
          coverUrl,
          independent: independent ?? false,
          pointsPerUnit: pointsPerUnit ?? 1,
          plazaId: plazaOf(req),
        },
      });
      if (retailer && passwordHash) {
        await tx.retailer.create({
          data: { name: retailer.name, email: retailer.email, passwordHash, mustChangePassword: true, storeId: store.id },
        });
      }
      return store;
    });
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
      return res.status(409).json({ error: "Ya existe un locatario con ese correo" });
    }
    throw err;
  }

  const created = await scoped(req).store.findUnique({
    where: { id: store.id },
    include: { retailer: { select: { id: true, name: true, email: true } } },
  });
  if (password) res.set("Cache-Control", "no-store");
  res.status(201).json(password ? { ...created, temporaryPassword: password } : created);
});

// The retailer signs in with its own account, linked to its store and so to this plaza. The
// temporary password is shown once in the response and must be changed on first sign-in.
// Whoever holds the plaza's session can open a store's portal this way, so it is limited and logged.
const allowAccess = createRateLimiter(30, 60 * 60 * 1000);
const TOO_MANY_ACCESSES = { error: "Creaste muchos accesos seguidos. Espera una hora e intenta de nuevo.", code: "RATE_LIMITED" };
const logAccess = (req: AuthedRequest, action: string, retailerId: string) =>
  console.info(JSON.stringify({ event: action, plazaId: plazaOf(req), adminId: req.userId, storeId: req.params.id, retailerId }));

const accessSchema = z.object({ name: z.string().trim().min(2).max(120), email: z.string().trim().email().max(200) }).strict();

router.post("/stores/:id/access", async (req: AuthedRequest, res) => {
  const parsed = accessSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json(validationErrorBody(parsed.error));
  if (!allowAccess(String(req.userId))) return res.status(429).json(TOO_MANY_ACCESSES);
  const db = scoped(req);
  const store = await db.store.findUnique({ where: { id: req.params.id }, select: { id: true, retailer: { select: { id: true } } } });
  if (!store) return res.status(404).json({ error: "Local no encontrado" });
  if (store.retailer) return res.status(409).json({ error: "Este local ya tiene acceso." });
  const password = temporaryPassword();
  try {
    const retailer = await db.retailer.create({
      data: { ...parsed.data, passwordHash: await bcrypt.hash(password, 10), mustChangePassword: true, storeId: store.id },
      select: { id: true, name: true, email: true },
    });
    logAccess(req, "RETAILER_ACCESS_CREATE", retailer.id);
    res.set("Cache-Control", "no-store").status(201).json({ retailer, temporaryPassword: password });
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
      return res.status(409).json({ error: "Ese correo o ese local ya tiene un acceso de locatario." });
    }
    throw err;
  }
});

// A retailer that lost its password: a new temporary one, which also closes its open sessions.
router.post("/stores/:id/temporary-password", async (req: AuthedRequest, res) => {
  if (!allowAccess(String(req.userId))) return res.status(429).json(TOO_MANY_ACCESSES);
  const result = await prisma.$transaction((tx) => resetRetailerPassword(tx, plazaOf(req), req.params.id));
  if (!result) return res.status(404).json({ error: "Este local no tiene acceso de locatario." });
  logAccess(req, "RETAILER_PASSWORD_RESET", result.retailer.id);
  res.set("Cache-Control", "no-store").json(result);
});

router.patch("/stores/:id", async (req: AuthedRequest, res) => {
  const { id } = req.params;
  const schema = z
    .object({ active: z.boolean().optional(), pointsPerUnit: pointsPerUnitSchema.optional(), ...coordinates })
    .refine(bothCoordinates, COORDINATES_ERROR);
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json(validationErrorBody(parsed.error));

  // A store of another plaza is "not found" (P2025 → 404).
  const store = await scoped(req).store.update({ where: { id }, data: parsed.data });
  const renewalsNotStopped = parsed.data.active === false ? await stopRenewals({ plazaId: store.plazaId, storeId: store.id }) : 0;
  res.json({ ...store, renewalsNotStopped });
});

router.get("/promotions", async (req: AuthedRequest, res) => {
  const db = scoped(req);
  // Drafts belong to the retailer until it publishes them.
  const promotions = await db.promotion.findMany({
    where: { draft: false },
    include: { store: { select: { name: true } } },
    orderBy: { createdAt: "desc" },
  });
  const used = await usedCoupons(db, promotions.map((p) => p.id));
  res.json(
    promotions.map((p) => ({ ...promotionBody(p), store: p.store.name, used: used.get(p.id) ?? 0 }))
  );
});

// Catalog rewards: coupons with a cost in points. Withdrawing one clears its cost, which takes it
// out of the catalog without touching the coupons members already obtained. Coupons issued by a
// retailer's promotion ("promo_<id>", see routes/wallet.ts) are not managed here.
const OWN_REWARD: Prisma.CouponWhereInput = { NOT: { id: { startsWith: "promo_" } } };

const REWARD_INCLUDE = {
  store: { select: { id: true, name: true, active: true } },
  _count: { select: { userCoupons: true } },
} satisfies Prisma.CouponInclude;

function rewardBody(r: Prisma.CouponGetPayload<{ include: typeof REWARD_INCLUDE }>) {
  return {
    id: r.id,
    title: r.title,
    description: r.description,
    type: r.type,
    value: r.value,
    pointsCost: r.pointsCost,
    expiresAt: r.expiresAt,
    store: r.store,
    claimed: r._count.userCoupons,
  };
}

router.get("/rewards", async (req: AuthedRequest, res) => {
  const rewards = await scoped(req).coupon.findMany({
    where: OWN_REWARD,
    include: REWARD_INCLUDE,
    orderBy: [{ createdAt: "desc" }, { id: "asc" }],
  });
  res.json(rewards.map(rewardBody));
});

const createRewardSchema = z.object({
  title: z.string().trim().min(2).max(120),
  description: z.string().trim().min(2).max(500),
  type: z.enum(["DISCOUNT", "CASHBACK", "PERK"]),
  // Short text shown on the coupon: "20%", "$100", "1 café".
  value: z.string().trim().min(1).max(40),
  pointsCost: z.number().int().positive().max(1_000_000),
  // Without a store, the reward is for the whole plaza.
  storeId: z.string().min(1).nullable().optional(),
  expiresAt: expiresAtSchema,
}).strict();

router.post("/rewards", async (req: AuthedRequest, res) => {
  const parsed = createRewardSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json(validationErrorBody(parsed.error));
  const { storeId, expiresAt, ...data } = parsed.data;
  const db = scoped(req);

  if (storeId) {
    // A store of another plaza is "not found".
    const store = await db.store.findFirst({ where: { id: storeId, active: true }, select: { id: true } });
    if (!store) return res.status(404).json({ error: "Elige un local activo de tu plaza." });
  }
  const plazaId = plazaOf(req);
  const row = { ...data, storeId: storeId ?? null, expiresAt: new Date(expiresAt) };
  const result = await db.$transaction(async (tx) => {
    // One publication at a time per plaza, so a retry or a double click cannot skip these checks.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('catalog'), hashtext(${plazaId}))`;
    if (await tx.coupon.findFirst({ where: { ...row, ...OWN_REWARD }, select: { id: true } })) {
      return { error: "Ya publicaste una recompensa igual. Revisa tu catálogo." };
    }
    // Members see at most this many rewards: more would be published but never shown.
    const live = await tx.coupon.count({ where: { ...OWN_REWARD, pointsCost: { gt: 0 }, expiresAt: { gt: new Date() } } });
    if (live >= COUPON_REWARDS_LIMIT) {
      return { error: `Ya tienes ${COUPON_REWARDS_LIMIT} recompensas vigentes, el máximo. Retira una para publicar otra.` };
    }
    return { reward: await tx.coupon.create({ data: { ...row, plazaId }, include: REWARD_INCLUDE }) };
  });
  if (!result.reward) return res.status(409).json({ error: result.error });
  res.status(201).json(rewardBody(result.reward));
});

router.post("/rewards/:id/withdraw", async (req: AuthedRequest, res) => {
  const { count } = await scoped(req).coupon.updateMany({
    where: { ...OWN_REWARD, id: req.params.id, pointsCost: { gt: 0 } },
    data: { pointsCost: null },
  });
  if (!count) return res.status(404).json({ error: "Esta recompensa ya no está en el catálogo." });
  res.json({ ok: true });
});

export default router;
