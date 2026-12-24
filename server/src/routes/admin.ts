import { Prisma } from "@prisma/client";
import bcrypt from "bcryptjs";
import { Router } from "express";
import { temporaryPassword } from "../lib/passwords";
import { z } from "zod";
import { stopRenewals } from "../lib/businessBilling";
import { validationErrorBody } from "../lib/validationError";
import { plazaWeekdayAndHour } from "../lib/fraud";
import { AuthedRequest, requireRole } from "../middleware/auth";
import { plazaOf, scoped } from "../lib/tenant";
import { imageUrlSchema } from "../lib/imageStorage";

const router = Router();
router.use(requireRole("admin"));

const POINTS_PER_MXN = 10;
const pointsPerUnitSchema = z.number().finite().positive().max(10);

// Every query below goes through scoped(req): only the admin's plaza is counted.
router.get("/metrics", async (req: AuthedRequest, res) => {
  const db = scoped(req);
  const [totalMembers, totalStores, activeStores, earnAgg, redeemAgg, storeGroups, earnTimestamps, pendingStores] =
    await Promise.all([
      db.user.count(),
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
});

router.post("/stores", async (req: AuthedRequest, res) => {
  const parsed = createStoreSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json(validationErrorBody(parsed.error));
  const { name, legalName, taxId, category, location, logoUrl, coverUrl, independent, pointsPerUnit, retailer } =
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

router.patch("/stores/:id", async (req: AuthedRequest, res) => {
  const { id } = req.params;
  const schema = z.object({ active: z.boolean().optional(), pointsPerUnit: pointsPerUnitSchema.optional() });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json(validationErrorBody(parsed.error));

  // A store of another plaza is "not found" (P2025 → 404).
  const store = await scoped(req).store.update({ where: { id }, data: parsed.data });
  const renewalsNotStopped = parsed.data.active === false ? await stopRenewals({ plazaId: store.plazaId, storeId: store.id }) : 0;
  res.json({ ...store, renewalsNotStopped });
});

router.get("/promotions", async (req: AuthedRequest, res) => {
  const promotions = await scoped(req).promotion.findMany({
    include: { store: { select: { name: true } }, _count: { select: { redemptions: true } } },
    orderBy: { createdAt: "desc" },
  });
  res.json(
    promotions.map((p) => ({
      id: p.id,
      title: p.title,
      description: p.description,
      store: p.store.name,
      pointsCost: p.pointsCost,
      active: p.active,
      expiresAt: p.expiresAt,
      redemptions: p._count.redemptions,
    }))
  );
});

export default router;
