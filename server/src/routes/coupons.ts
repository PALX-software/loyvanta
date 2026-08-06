import { Router } from "express";
import { AuthedRequest, requireAuth } from "../middleware/auth";
import { prisma } from "../lib/prisma";

const router = Router();

router.get("/", requireAuth, async (req: AuthedRequest, res) => {
  const userCoupons = await prisma.userCoupon.findMany({
    where: { userId: req.userId },
    include: { coupon: { include: { store: true } } },
    orderBy: { assignedAt: "desc" },
  });

  res.json(
    userCoupons.map((uc) => ({
      id: uc.id,
      status: uc.status,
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

router.post("/:userCouponId/redeem", requireAuth, async (req: AuthedRequest, res) => {
  const { userCouponId } = req.params;

  const userCoupon = await prisma.userCoupon.findUnique({
    where: { id: userCouponId },
    include: { coupon: true },
  });

  if (!userCoupon || userCoupon.userId !== req.userId) {
    return res.status(404).json({ error: "Coupon not found" });
  }
  if (userCoupon.status !== "ACTIVE") {
    return res.status(400).json({ error: "Coupon is not active" });
  }
  if (userCoupon.coupon.expiresAt < new Date()) {
    return res.status(400).json({ error: "Coupon has expired" });
  }

  const updated = await prisma.userCoupon.update({
    where: { id: userCouponId },
    data: { status: "REDEEMED", redeemedAt: new Date() },
  });

  res.json({ id: updated.id, status: updated.status, redeemedAt: updated.redeemedAt });
});

export default router;
