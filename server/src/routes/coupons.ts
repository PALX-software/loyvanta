import { Router } from "express";
import { AuthedRequest, requireRole } from "../middleware/auth";
import { couponCode } from "../lib/couponCodes";
import { plazaOf, scoped } from "../lib/tenant";

const router = Router();
router.use(requireRole("user"));

router.get("/", async (req: AuthedRequest, res) => {
  const userCoupons = await scoped(req).userCoupon.findMany({
    where: { userId: req.userId },
    include: { coupon: { include: { store: true } } },
    orderBy: { assignedAt: "desc" },
  });

  const now = new Date();
  res.json(
    userCoupons.map((uc) => ({
      id: uc.id,
      status: uc.status === "ACTIVE" && uc.coupon.expiresAt <= now ? "EXPIRED" : uc.status,
      redeemedAt: uc.redeemedAt,
      title: uc.coupon.title,
      description: uc.coupon.description,
      type: uc.coupon.type,
      value: uc.coupon.value,
      store: uc.coupon.store?.name ?? null,
      expiresAt: uc.coupon.expiresAt,
    }))
  );
});

const findOwn = (req: AuthedRequest) =>
  scoped(req).userCoupon.findFirst({
    where: { id: req.params.userCouponId, userId: req.userId },
    include: { coupon: { select: { expiresAt: true } }, useCode: { include: { store: { select: { name: true } } } } },
  });
const UNAVAILABLE = { error: "Este cupón ya no está disponible." };
const NOT_FOUND = { error: "Cupón no encontrado" };

// Status of one coupon: the member's screen asks until the store reads the code.
router.get("/:userCouponId", async (req: AuthedRequest, res) => {
  const userCoupon = await findOwn(req);
  if (!userCoupon) return res.status(404).json(NOT_FOUND);
  res.set("Cache-Control", "no-store");
  res.json({ status: userCoupon.status, redeemedAt: userCoupon.redeemedAt, store: userCoupon.useCode?.store?.name ?? null });
});

// One-time code the retailer reads to use the coupon (POST /retailer/coupons/redeem).
router.post("/:userCouponId/code", async (req: AuthedRequest, res) => {
  const userCoupon = await findOwn(req);
  if (!userCoupon) return res.status(404).json(NOT_FOUND);
  if (userCoupon.status !== "ACTIVE") return res.status(400).json(UNAVAILABLE);
  if (userCoupon.coupon.expiresAt <= new Date()) {
    return res.status(400).json({ error: "Este cupón ya venció.", code: "COUPON_EXPIRED" });
  }
  const current = await couponCode(plazaOf(req), userCoupon.id, userCoupon.coupon.expiresAt);
  if (!current) return res.status(400).json(UNAVAILABLE);
  const { code, expiresAt } = current;
  res.set("Cache-Control", "no-store");
  // Seconds, not a date: the phone's clock may be wrong.
  res.json({ code, expiresInSeconds: Math.max(0, Math.floor((expiresAt.getTime() - Date.now()) / 1000)) });
});

// Members no longer mark their own coupons as used. Older versions of the app still ask for it.
router.post("/:userCouponId/redeem", (_req, res) => {
  res.status(410).json({ error: "Actualiza la app para usar tus cupones: ahora el local valida un código.", code: "APP_UPDATE_REQUIRED" });
});

export default router;
