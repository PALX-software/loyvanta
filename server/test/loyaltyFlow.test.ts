import { afterAll, beforeEach, expect, it } from "vitest";
import { prisma } from "../src/lib/prisma";
import { api, bearer, createRetailer, createStore, registerUser, resetDb } from "./helpers";

beforeEach(resetDb);
afterAll(() => prisma.$disconnect());

it("unlocks a reward with a retailer purchase and spends the points only when claiming it", async () => {
  const store = await createStore({ pointsPerUnit: 2 });
  const retailer = bearer(await createRetailer(store.id));
  const member = bearer((await registerUser()).token);
  const coupon = await prisma.coupon.create({
    data: {
      title: "10% de descuento",
      description: "Descuento en tienda",
      type: "DISCOUNT",
      value: "10%",
      storeId: store.id,
      pointsCost: 1500,
      expiresAt: new Date(Date.now() + 86400000),
    },
  });

  const wallet = () => api().get("/wallet").set(member).expect(200);
  const rewards = () => api().get("/wallet/rewards").set(member).expect(200);
  const initial = await wallet();
  expect(initial.body).toMatchObject({ points: 0, tier: "SILVER", activeCoupons: [] });
  expect((await rewards()).body).toMatchObject([
    { id: coupon.id, pointsCost: 1500, pointsToUnlock: 1500, unlocked: false, expiresAt: coupon.expiresAt.toISOString() },
  ]);

  const purchase = await api()
    .post("/retailer/points/award")
    .set(retailer)
    .send({ memberCode: initial.body.memberCode, amountSpent: 2600 })
    .expect(200);
  expect(purchase.body).toMatchObject({ pointsEarned: 5200, totalPoints: 5200, tier: "GOLD" });
  const [reward] = (await rewards()).body;
  expect(reward).toMatchObject({ id: coupon.id, pointsCost: 1500, pointsToUnlock: 0, unlocked: true });

  const claim = await api()
    .post(`/wallet/rewards/${reward.id}/claim`)
    .set(member)
    .send({ pointsCost: reward.pointsCost })
    .expect(201);
  expect(claim.body).toMatchObject({ id: expect.any(String), couponId: coupon.id, points: 3700, tier: "SILVER" });
  const balance = { points: 3700, tier: "SILVER", pointsToNext: 1300 };
  expect((await wallet()).body).toMatchObject({
    ...balance,
    activeCoupons: [{ id: claim.body.id, couponId: coupon.id, store: store.name }],
  });
  expect((await rewards()).body).toEqual([]);

  // Using the issued coupon must not charge the member again or put it back in the catalog.
  await api().post(`/coupons/${claim.body.id}/redeem`).set(member).expect(200);
  expect((await wallet()).body).toMatchObject({ ...balance, activeCoupons: [] });
  expect((await rewards()).body).toEqual([]);
  const coupons = await api().get("/coupons").set(member).expect(200);
  expect(coupons.body).toMatchObject([{ id: claim.body.id, status: "REDEEMED", redeemedAt: expect.any(String) }]);

  const history = await api().get("/wallet/history").set(member).expect(200);
  expect(history.body).toHaveLength(2);
  expect(history.body).toEqual(expect.arrayContaining([
    expect.objectContaining({ type: "EARN", amount: 5200, amountSpent: 2600, store: store.name }),
    expect.objectContaining({ type: "REDEEM", amount: -1500 }),
  ]));
  const analytics = await api().get("/retailer/analytics").set(retailer).expect(200);
  expect(analytics.body).toMatchObject({ visits: 1, uniqueCustomers: 1, pointsIssued: 5200 });
});
