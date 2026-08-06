import { Router } from "express";
import { z } from "zod";
import { prisma } from "../lib/prisma";
import { upload } from "../lib/upload";
import { AuthedRequest, requireRole } from "../middleware/auth";

const router = Router();
router.use(requireRole("retailer"));

async function getOwnStore(retailerId: string) {
  const retailer = await prisma.retailer.findUniqueOrThrow({
    where: { id: retailerId },
    include: { store: true },
  });
  return retailer.store;
}

router.get("/me", async (req: AuthedRequest, res) => {
  const retailer = await prisma.retailer.findUniqueOrThrow({
    where: { id: req.userId },
    include: { store: true },
  });
  res.json({ id: retailer.id, name: retailer.name, email: retailer.email, store: retailer.store });
});

const WEEKDAY_LABELS = ["DOM", "LUN", "MAR", "MIE", "JUE", "VIE", "SAB"];

router.get("/analytics", async (req: AuthedRequest, res) => {
  const store = await getOwnStore(req.userId as string);

  const transactions = await prisma.pointsTransaction.findMany({
    where: { storeId: store.id, type: "EARN" },
  });

  const visits = transactions.length;
  const uniqueCustomerIds = new Set(transactions.map((t) => t.userId));
  const visitsByCustomer = new Map<string, number>();
  for (const t of transactions) {
    visitsByCustomer.set(t.userId, (visitsByCustomer.get(t.userId) ?? 0) + 1);
  }
  const repeatCustomers = [...visitsByCustomer.values()].filter((count) => count > 1).length;
  const pointsIssued = transactions.reduce((sum, t) => sum + t.amount, 0);
  const repeatRate = uniqueCustomerIds.size > 0 ? (repeatCustomers / uniqueCustomerIds.size) * 100 : 0;

  const weekdayCounts = new Array(7).fill(0);
  for (const t of transactions) {
    weekdayCounts[t.createdAt.getDay()] += 1;
  }
  const weeklyVisits = [1, 2, 3, 4, 5].map((day) => ({ day: WEEKDAY_LABELS[day], visits: weekdayCounts[day] }));

  const redeemedPromotions = await prisma.promotionRedemption.findMany({
    where: { promotion: { storeId: store.id } },
    include: { promotion: { select: { pointsCost: true } } },
  });
  const promotionRedemptions = redeemedPromotions.length;
  const pointsRedeemed = redeemedPromotions.reduce((sum, r) => sum + r.promotion.pointsCost, 0);

  const profileFields = [store.logoUrl, store.coverUrl, store.tagline, store.location];
  const profileCompleteness = Math.round(
    (profileFields.filter(Boolean).length / profileFields.length) * 100
  );

  const activePromotions = await prisma.promotion.count({ where: { storeId: store.id, active: true } });

  res.json({
    storeName: store.name,
    tagline: store.tagline,
    perks: store.perks ? store.perks.split(",").map((p) => p.trim()) : [],
    rating: store.rating,
    reviewCount: store.reviewCount,
    logoUrl: store.logoUrl,
    visits,
    uniqueCustomers: uniqueCustomerIds.size,
    repeatCustomers,
    repeatRate,
    pointsIssued,
    pointsRedeemed,
    promotionRedemptions,
    weeklyVisits,
    profileCompleteness,
    activePromotions,
  });
});

router.get("/promotions", async (req: AuthedRequest, res) => {
  const promotions = await prisma.promotion.findMany({
    where: { retailerId: req.userId },
    include: { _count: { select: { redemptions: true } } },
    orderBy: { createdAt: "desc" },
  });
  res.json(
    promotions.map((p) => ({
      id: p.id,
      title: p.title,
      description: p.description,
      pointsCost: p.pointsCost,
      active: p.active,
      expiresAt: p.expiresAt,
      redemptions: p._count.redemptions,
    }))
  );
});

const createPromotionSchema = z.object({
  title: z.string().min(2),
  description: z.string().min(2),
  pointsCost: z.number().int().positive(),
  expiresAt: z.string(),
});

router.post("/promotions", async (req: AuthedRequest, res) => {
  const parsed = createPromotionSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.flatten() });

  const store = await getOwnStore(req.userId as string);
  const promotion = await prisma.promotion.create({
    data: {
      retailerId: req.userId as string,
      storeId: store.id,
      title: parsed.data.title,
      description: parsed.data.description,
      pointsCost: parsed.data.pointsCost,
      expiresAt: new Date(parsed.data.expiresAt),
    },
  });
  res.status(201).json(promotion);
});

router.patch("/promotions/:id", async (req: AuthedRequest, res) => {
  const schema = z.object({ active: z.boolean() });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.flatten() });

  const promotion = await prisma.promotion.findUnique({ where: { id: req.params.id } });
  if (!promotion || promotion.retailerId !== req.userId) {
    return res.status(404).json({ error: "Promotion not found" });
  }

  const updated = await prisma.promotion.update({
    where: { id: req.params.id },
    data: { active: parsed.data.active },
  });
  res.json(updated);
});

router.patch("/store", async (req: AuthedRequest, res) => {
  const schema = z.object({
    pointsPerUnit: z.number().positive().optional(),
    tagline: z.string().optional(),
    perks: z.string().optional(),
    logoUrl: z.string().optional(),
    coverUrl: z.string().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.flatten() });

  const store = await getOwnStore(req.userId as string);
  const updated = await prisma.store.update({
    where: { id: store.id },
    data: parsed.data,
  });
  res.json(updated);
});

router.post("/upload", upload.single("file"), (req, res) => {
  if (!req.file) return res.status(400).json({ error: "No file uploaded" });
  res.json({ url: `/uploads/${req.file.filename}` });
});

export default router;
