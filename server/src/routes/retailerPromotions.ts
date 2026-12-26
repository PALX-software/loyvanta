import { Prisma } from "@prisma/client";
import { Router } from "express";
import {
  openCampaign, promotionBody, promotionChangeSchema, promotionResults, promotionSchema, startsTooEarly, usedCoupons,
} from "../lib/campaigns";
import { plazaOf, scoped } from "../lib/tenant";
import { validationErrorBody } from "../lib/validationError";
import { AuthedRequest, requireRole } from "../middleware/auth";

// Promotions of a store, that members get with points. Every query is
// limited to the caller's plaza (scoped) and to the promotions of the caller.
const router = Router();
router.use(requireRole("retailer"));

const NOT_FOUND = { error: "Promoción no encontrada", code: "PROMOTION_NOT_FOUND" };
const ENDS_TOO_EARLY = { error: "La fecha en que termina debe ser futura y posterior a la de inicio.", code: "END_IN_PAST" };
const conflict = (error: string) => ({ error, code: "PROMOTION_STATE" });
const own = (req: AuthedRequest): Prisma.PromotionWhereInput => ({ id: req.params.id, retailerId: req.userId as string });

router.get("/", async (req: AuthedRequest, res) => {
  const db = scoped(req);
  const promotions = await db.promotion.findMany({ where: { retailerId: req.userId }, orderBy: [{ createdAt: "desc" }, { id: "asc" }] });
  const used = await usedCoupons(db, promotions.map((p) => p.id));
  res.json(promotions.map((p) => ({ ...promotionBody(p), used: used.get(p.id) ?? 0 })));
});

router.post("/", async (req: AuthedRequest, res) => {
  const parsed = promotionSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json(validationErrorBody(parsed.error));
  const { startsAt, expiresAt, ...data } = parsed.data;
  const start = startsAt ? new Date(startsAt) : new Date();
  if (startsTooEarly(start)) return res.status(400).json({ error: "La promoción no puede empezar antes de hoy.", code: "START_IN_PAST" });
  const end = new Date(expiresAt);
  if (end <= start || (!data.draft && end <= new Date())) return res.status(400).json(ENDS_TOO_EARLY);

  const db = scoped(req);
  const { storeId } = await db.retailer.findUniqueOrThrow({ where: { id: req.userId as string }, select: { storeId: true } });
  const promotion = await db.promotion.create({
    data: { ...data, plazaId: plazaOf(req), retailerId: req.userId as string, storeId, startsAt: start, expiresAt: end },
  });
  res.status(201).json(promotionBody(promotion));
});

router.get("/:id", async (req: AuthedRequest, res) => {
  const db = scoped(req);
  const promotion = await db.promotion.findFirst({
    where: own(req),
    include: {
      invitations: { where: { status: "JOINED" }, include: { campaign: { select: { id: true, name: true, startsAt: true, endsAt: true, endedAt: true } } } },
    },
  });
  if (!promotion) return res.status(404).json(NOT_FOUND);
  res.json({
    ...promotionBody(promotion),
    campaigns: promotion.invitations.map((i) => i.campaign),
    results: await promotionResults(db, plazaOf(req), promotion),
  });
});

// Full edit, only until the first member gets it: what members already accepted never changes.
router.put("/:id", async (req: AuthedRequest, res) => {
  const parsed = promotionSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json(validationErrorBody(parsed.error));
  const { startsAt, expiresAt, ...data } = parsed.data;

  const result = await scoped(req).$transaction(async (tx) => {
    // Lock the row: a claim or an answer to the plaza waits for this edit, or the other way around.
    await tx.promotion.updateMany({ where: own(req), data: { claimed: { increment: 0 } } });
    const current = await tx.promotion.findFirst({ where: own(req) });
    if (!current) return { status: 404, body: NOT_FOUND };
    if (current.endedAt || (!current.draft && current.expiresAt <= new Date())) {
      return { status: 409, body: conflict("Esta promoción ya terminó. Crea una nueva.") };
    }
    // The redemptions too: an API version older than campaigns issues coupons without counting them.
    const claimed = current.claimed > 0 || (await tx.promotionRedemption.findFirst({ where: { promotionId: current.id }, select: { id: true } }));
    if (claimed) {
      return { status: 409, body: conflict("Un socio ya obtuvo esta promoción: solo puedes subir su límite de cupones.") };
    }
    if (!current.draft && data.draft) return { status: 409, body: conflict("Esta promoción ya está publicada. Puedes pausarla.") };
    const start = startsAt ? new Date(startsAt) : current.draft ? new Date() : current.startsAt;
    const end = new Date(expiresAt);
    // Keeping the start of a published campaign is fine; publishing a draft needs a date from today on.
    if (startsTooEarly(start, current.draft && !data.draft ? undefined : current.startsAt)) {
      return { status: 400, body: { error: "La promoción no puede empezar antes de hoy.", code: "START_IN_PAST" } };
    }
    if (end <= start || (!data.draft && end <= new Date())) return { status: 400, body: ENDS_TOO_EARLY };
    const outside = await tx.campaignInvitation.findFirst({
      where: {
        promotionId: current.id,
        status: "JOINED",
        campaign: { ...openCampaign(), OR: [{ startsAt: { gte: end } }, { endsAt: { lte: start } }] },
      },
      select: { campaign: { select: { name: true } } },
    });
    if (outside) {
      return { status: 409, body: conflict(`Con esas fechas quedaría fuera de «${outside.campaign.name}», la campaña de la plaza en la que participas.`) };
    }
    const updated = await tx.promotion.update({
      where: { id: current.id },
      data: { ...data, value: data.value ?? null, maxClaims: data.maxClaims ?? null, minTier: data.minTier ?? null, startsAt: start, expiresAt: end },
    });
    return { status: 200, body: promotionBody(updated) };
  });
  res.status(result.status).json(result.body);
});

// Pause, resume or raise the coupon limit. Coupons already issued stay valid.
router.patch("/:id", async (req: AuthedRequest, res) => {
  const parsed = promotionChangeSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json(validationErrorBody(parsed.error));
  const { active, maxClaims } = parsed.data;
  const db = scoped(req);
  const live: Prisma.PromotionWhereInput = { ...own(req), draft: false, endedAt: null, expiresAt: { gt: new Date() } };
  const { count } = await db.promotion.updateMany(
    active !== undefined
      ? { where: live, data: { active } }
      : {
          // Never lower it: members may already count on it. Null removes the limit.
          where: { ...live, ...(maxClaims === null ? {} : { maxClaims: { lt: maxClaims } }) },
          data: { maxClaims },
        }
  );
  const promotion = await db.promotion.findFirst({ where: own(req) });
  if (!promotion) return res.status(404).json(NOT_FOUND);
  if (!count) {
    const state = promotionBody(promotion).status;
    if (state === "DRAFT") return res.status(409).json(conflict("Esta promoción es un borrador. Publícala primero."));
    if (state === "ENDED") return res.status(409).json(conflict("Esta promoción ya terminó. Crea una nueva."));
    return res.status(409).json(conflict("El límite de cupones solo puede subir."));
  }
  res.json(promotionBody(promotion));
});

// Final: nobody else can get it. Coupons already issued can still be used until they expire.
router.post("/:id/end", async (req: AuthedRequest, res) => {
  const db = scoped(req);
  await db.promotion.updateMany({ where: { ...own(req), draft: false, endedAt: null, expiresAt: { gt: new Date() } }, data: { endedAt: new Date() } });
  const promotion = await db.promotion.findFirst({ where: own(req) });
  if (!promotion) return res.status(404).json(NOT_FOUND);
  if (promotion.draft) return res.status(409).json(conflict("Esta promoción es un borrador. Puedes eliminarlo."));
  res.json(promotionBody(promotion));
});

router.delete("/:id", async (req: AuthedRequest, res) => {
  const { count } = await scoped(req).promotion.deleteMany({ where: { ...own(req), draft: true } });
  if (!count) return res.status(404).json({ error: "Borrador no encontrado", code: "PROMOTION_NOT_FOUND" });
  res.json({ ok: true });
});

export default router;
