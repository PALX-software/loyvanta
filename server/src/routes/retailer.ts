import { Prisma } from "@prisma/client";
import { Response, Router } from "express";
import { z } from "zod";
import { validationErrorBody } from "../lib/validationError";
import { createRateLimiter } from "../assistant/rateLimit";
import { normalizeCode, readCouponCode, useCouponCode } from "../lib/couponCodes";
import { hasProFeatures } from "../lib/businessBilling";
import { DAILY_LIMIT_MESSAGE, DailyLimitError, plazaWeekdayAndHour, recordLimitAlert } from "../lib/fraud";
import { ClosedAccountError } from "../lib/memberAccount";
import { awardLedgerId, awardPoints, BalanceLimitError, InactiveStoreError, MAX_POINTS } from "../lib/points";
import { plazaOf, scoped, TenantClient } from "../lib/tenant";
import { expiresAtSchema } from "../lib/expiry";
import { imageUrlSchema } from "../lib/imageStorage";
import { MAX_PERKS, perkList } from "../lib/perks";
import { safeText } from "../lib/safeText";
import { requireImageUploads, saveUpload, upload } from "../lib/upload";
import { AuthedRequest, requireRole, STORE_INACTIVE_BODY } from "../middleware/auth";

const MEMBER_NOT_FOUND_BODY = { error: "Socio no encontrado", code: "MEMBER_NOT_FOUND" };
const router = Router();
router.use(requireRole("retailer"));

// Every query goes through scoped(req): the retailer's plaza (that of its store) is added to
// each filter, so a member code, promotion or ledger id of another plaza is "not found".
async function getOwnStore(req: AuthedRequest) {
  const retailer = await scoped(req).retailer.findUniqueOrThrow({
    where: { id: req.userId as string },
    include: { store: true },
  });
  return retailer.store;
}

// Reads the one-time code of a member's coupon: first to see what it is, then to use it.
const allowCode = createRateLimiter(120, 10 * 60 * 1000);
const codeSchema = z.object({ code: z.string().max(40).transform(normalizeCode).pipe(z.string().min(1, "Escribe el código del cupón.")) }).strict();

for (const [path, action] of [["/coupons/check", readCouponCode], ["/coupons/redeem", useCouponCode]] as const) {
  router.post(path, async (req: AuthedRequest, res) => {
    const parsed = codeSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json(validationErrorBody(parsed.error));
    if (!allowCode(String(req.userId))) return res.status(429).json({ error: "Hiciste muchos intentos seguidos. Espera unos minutos." });
    const { refusal, ...result } = await action(scoped(req), await getOwnStore(req), parsed.data.code);
    if (refusal) return res.status(refusal.status).json(refusal.body);
    res.json(result);
  });
}

router.get("/me", async (req: AuthedRequest, res) => {
  const retailer = await scoped(req).retailer.findUniqueOrThrow({
    where: { id: req.userId },
    include: { store: true },
  });
  res.json({ id: retailer.id, name: retailer.name, email: retailer.email, store: retailer.store });
});

const WEEKDAY_LABELS = ["DOM", "LUN", "MAR", "MIÉ", "JUE", "VIE", "SÁB"];
/** Monday to Sunday, as indexes of Date#getDay(). */
const WEEK_ORDER = [1, 2, 3, 4, 5, 6, 0];

router.get("/analytics", async (req: AuthedRequest, res) => {
  const store = await getOwnStore(req);

  const db = scoped(req);
  const transactions = await db.pointsTransaction.findMany({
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
    // The plaza's calendar, not the server's (Cloudflare runs in UTC).
    weekdayCounts[plazaWeekdayAndHour(t.createdAt).weekday] += 1;
  }
  const weeklyVisits = WEEK_ORDER.map((day) => ({ day: WEEKDAY_LABELS[day], visits: weekdayCounts[day] }));

  const redeemedPromotions = await db.promotionRedemption.findMany({
    where: { promotion: { storeId: store.id } },
    include: { promotion: { select: { pointsCost: true } } },
  });
  const promotionRedemptions = redeemedPromotions.length;
  const pointsRedeemed = redeemedPromotions.reduce((sum, r) => sum + r.promotion.pointsCost, 0);

  const profileFields = [store.logoUrl, store.coverUrl, store.tagline, store.location];
  const profileCompleteness = Math.round(
    (profileFields.filter(Boolean).length / profileFields.length) * 100
  );

  const pro = await hasProFeatures(store.plazaId, store.id);
  const activePromotions = await db.promotion.count({ where: { storeId: store.id, active: true, expiresAt: { gt: new Date() } } });

  res.json({
    storeName: store.name,
    tagline: store.tagline,
    perks: perkList(store.perks),
    rating: store.rating,
    reviewCount: store.reviewCount,
    logoUrl: store.logoUrl,
    visits,
    uniqueCustomers: uniqueCustomerIds.size,
    // Solo Plan Pro: null si el plan del local no lo incluye.
    repeatCustomers: pro ? repeatCustomers : null,
    repeatRate: pro ? repeatRate : null,
    pointsIssued,
    pointsRedeemed,
    promotionRedemptions,
    weeklyVisits: pro ? weeklyVisits : null,
    profileCompleteness,
    activePromotions,
  });
});

router.get("/promotions", async (req: AuthedRequest, res) => {
  const promotions = await scoped(req).promotion.findMany({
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
  pointsCost: z.number().int().positive().max(1_000_000),
  expiresAt: expiresAtSchema,
});

router.post("/promotions", async (req: AuthedRequest, res) => {
  const parsed = createPromotionSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json(validationErrorBody(parsed.error));

  const store = await getOwnStore(req);
  const promotion = await scoped(req).promotion.create({
    data: {
      plazaId: plazaOf(req),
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
  if (!parsed.success) return res.status(400).json(validationErrorBody(parsed.error));

  const db = scoped(req);
  const promotion = await db.promotion.findUnique({ where: { id: req.params.id } });
  if (!promotion || promotion.retailerId !== req.userId) {
    return res.status(404).json({ error: "Promoción no encontrada" });
  }

  const updated = await db.promotion.update({
    where: { id: req.params.id },
    data: { active: parsed.data.active },
  });
  res.json(updated);
});

router.patch("/store", async (req: AuthedRequest, res) => {
  // The points rate is a plaza-wide business rule: only the admin may set it.
  if (req.body && typeof req.body === "object" && "pointsPerUnit" in req.body) {
    return res.status(400).json({ error: "Solo la administración de la plaza puede cambiar la tasa de puntos" });
  }
  const store = await getOwnStore(req);
  // Los socios los leen en el directorio: cortos y en una línea. Lo que ya estaba guardado no se
  // revisa de nuevo, para que un texto antiguo más largo no impida cambiar el logotipo.
  const line = (field: "tagline" | "perks", max: number, message: string) =>
    z.string()
      .transform((v) => (v === store[field] ? v : v.trim()))
      .refine((v) => v === store[field] || v.length <= max, message)
      .refine((v) => v === store[field] || !v || safeText(v, false), "Usa solo texto en una línea");
  const schema = z.object({
    tagline: line("tagline", 120, "El lema puede tener hasta 120 caracteres").optional(),
    perks: line("perks", 300, "Los servicios destacados pueden tener hasta 300 caracteres en total")
      .refine((v) => v === store.perks || perkList(v).length <= MAX_PERKS, `Puedes mostrar hasta ${MAX_PERKS} servicios`)
      .optional(),
    logoUrl: imageUrlSchema,
    coverUrl: imageUrlSchema,
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json(validationErrorBody(parsed.error));

  const updated = await scoped(req).store.update({
    where: { id: store.id },
    data: parsed.data,
  });
  res.json(updated);
});

// Keep the daily MXN limit per store (lib/fraud.ts) at or above this amount.
export const MAX_AMOUNT_SPENT = 100000;

const awardSchema = z.object({
  memberCode: z.string().trim().min(1),
  amountSpent: z.number().positive().max(MAX_AMOUNT_SPENT).refine((n) => Number(n.toFixed(2)) === n),
  ticketReference: z.string().trim().min(1).max(64).transform((s) => s.normalize("NFC").toUpperCase()).optional(),
});

// Registers a purchase at the retailer's own store: the cashier enters the member's
// code (shown as QR in the member app) and the ticket amount; points are computed
// from the store's pointsPerUnit. This is how members earn points for purchases.
// Optional Idempotency-Key header: one key per submit attempt, reused on its retries.
// Without a receipt number, a repeated key for the same member and amount replays the
// original result (200, `replayed: true`) without crediting again; a repeated key for
// a different purchase is rejected with 409. A receipt number, when given, takes
// precedence and keeps its own "Ticket ya registrado" 409.
const idempotencyKeySchema = z.string().regex(/^[A-Za-z0-9_-]{8,128}$/);

// Answers a repeated Idempotency-Key: the original result for the same member and
// amount, or 409 when the key belongs to a different purchase.
async function replayPurchase(
  db: TenantClient,
  res: Response,
  storeId: string,
  idempotencyKey: string,
  member: { id: string; name: string; memberCode: string },
  amountSpent: number
) {
  const id = awardLedgerId({ storeId, idempotencyKey }) as string;
  const previous = await db.pointsTransaction.findUnique({ where: { id } });
  if (!previous || previous.userId !== member.id || previous.amountSpent !== amountSpent) {
    return res.status(409).json({ error: "Esta clave de idempotencia ya se usó para otra compra", code: "IDEMPOTENCY_MISMATCH" });
  }
  const current = await db.user.findUniqueOrThrow({ where: { id: member.id }, select: { points: true, tier: true } });
  return res.json({
    member: { name: member.name, memberCode: member.memberCode, tier: current.tier },
    pointsEarned: previous.amount,
    totalPoints: current.points,
    tier: current.tier,
    replayed: true,
  });
}

router.post("/points/award", async (req: AuthedRequest, res) => {
  const parsed = awardSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json(validationErrorBody(parsed.error));
  const { memberCode, amountSpent, ticketReference } = parsed.data;
  const rawKey = req.get("Idempotency-Key");
  const parsedKey = rawKey === undefined ? undefined : idempotencyKeySchema.safeParse(rawKey);
  if (parsedKey && !parsedKey.success) {
    return res.status(400).json({ error: "Idempotency-Key no válida: usa de 8 a 128 letras, números, guiones o guiones bajos" });
  }
  const idempotencyKey = ticketReference ? undefined : parsedKey?.data;
  const db = scoped(req);
  const plazaId = plazaOf(req);
  const store = await getOwnStore(req);
  // Only members of the retailer's own plaza: a code from another plaza is "Socio no encontrado".
  const member = await db.user.findUnique({ where: { memberCode: memberCode.toUpperCase() } });

  // A retry of a purchase that already landed must replay it even if the balance changed
  // since, so the cashier's attempt can resolve. A deactivated store never gets here: its
  // retailer's session is refused (STORE_INACTIVE) until it is reactivated, and the retry
  // is replayed then.
  if (idempotencyKey && member) {
    const id = awardLedgerId({ storeId: store.id, idempotencyKey }) as string;
    const landed = await db.pointsTransaction.findUnique({ where: { id }, select: { userId: true, amountSpent: true } });
    // Only an exact retry (same member and amount) replays early; anything else follows the
    // normal checks, so an inactive store cannot probe which member codes exist.
    if (landed && landed.userId === member.id && landed.amountSpent === amountSpent) {
      return replayPurchase(db, res, store.id, idempotencyKey, member, amountSpent);
    }
  }

  if (!store.active) return res.status(403).json(STORE_INACTIVE_BODY);
  if (!member) return res.status(404).json(MEMBER_NOT_FOUND_BODY);

  const pointsEarned = Math.round(amountSpent * store.pointsPerUnit);
  if (!Number.isSafeInteger(pointsEarned) || pointsEarned > MAX_POINTS) {
    return res.status(409).json({ error: "El saldo excedería el límite permitido", code: "BALANCE_LIMIT" });
  }
  if (pointsEarned < 1) {
    return res.status(400).json({ error: "El monto de la compra no alcanza para generar puntos" });
  }

  try {
    // pointsEarned is what was actually credited (includes the Elite 2x when it applied).
    const { points: totalPoints, tier, pointsEarned: credited } = await awardPoints(plazaId, member.id, pointsEarned, "Compra en tienda", {
      storeId: store.id,
      amountSpent,
      ticketReference,
      idempotencyKey,
      purchase: true,
    });
    res.json({
      member: { name: member.name, memberCode: member.memberCode, tier },
      pointsEarned: credited,
      totalPoints,
      tier,
    });
  } catch (err) {
    if (err instanceof InactiveStoreError) return res.status(403).json(STORE_INACTIVE_BODY);
    if (err instanceof ClosedAccountError) return res.status(404).json(MEMBER_NOT_FOUND_BODY);
    if (err instanceof DailyLimitError) {
      // Nothing was credited; leave a trace for the plaza's review (ids only).
      // A failure to record the alert must not hide the limit from the cashier.
      await recordLimitAlert(plazaId, member.id, store.id, err).catch((alertErr) => console.error(alertErr));
      return res.status(409).json({ error: DAILY_LIMIT_MESSAGE, code: "DAILY_LIMIT" });
    }
    if (err instanceof BalanceLimitError) {
      return res.status(409).json({ error: "El saldo excedería el límite permitido", code: "BALANCE_LIMIT" });
    }
    if (ticketReference && err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
      return res.status(409).json({ error: "Ticket ya registrado", code: "TICKET_DUPLICATE" });
    }
    if (idempotencyKey && err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
      return replayPurchase(db, res, store.id, idempotencyKey, member, amountSpent);
    }
    throw err;
  }
});

router.post("/upload", requireImageUploads, upload.single("file"), saveUpload);

export default router;
