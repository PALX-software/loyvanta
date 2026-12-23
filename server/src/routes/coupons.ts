import { Router } from "express";
import { AuthedRequest, requireRole } from "../middleware/auth";
import { scoped } from "../lib/tenant";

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

router.post("/:userCouponId/redeem", async (req: AuthedRequest, res) => {
  const { userCouponId } = req.params;

  const db = scoped(req);
  const userCoupon = await db.userCoupon.findUnique({
    where: { id: userCouponId },
    include: { coupon: true },
  });

  if (!userCoupon || userCoupon.userId !== req.userId) {
    return res.status(404).json({ error: "Cupón no encontrado" });
  }
  if (userCoupon.status !== "ACTIVE") {
    return res.status(400).json({ error: "Este cupón ya no está disponible." });
  }
  if (userCoupon.coupon.expiresAt <= new Date()) {
    return res.status(400).json({ error: "Este cupón ya venció.", code: "COUPON_EXPIRED" });
  }

  // Conditional update so two simultaneous requests can't both redeem it.
  const redeemedAt = new Date();
  const { count } = await db.userCoupon.updateMany({
    where: { id: userCouponId, userId: req.userId, status: "ACTIVE", coupon: { expiresAt: { gt: redeemedAt } } },
    data: { status: "REDEEMED", redeemedAt },
  });
  if (count === 0) {
    return res.status(400).json({ error: "Este cupón ya no está disponible." });
  }

  res.json({ id: userCouponId, status: "REDEEMED", redeemedAt });
});

export default router;
