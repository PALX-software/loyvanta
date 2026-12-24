import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { runTool } from "../src/assistant/tools";
import { prisma } from "../src/lib/prisma";
import { api, bearer, createRetailer, createStore, registerUser, resetDb, TEST_PLAZA_ID } from "./helpers";

beforeEach(resetDb);
afterAll(() => prisma.$disconnect());

async function giveCoupon(userId: string, expiresAt = new Date(Date.now() + 86400000)) {
  const coupon = await prisma.coupon.create({
    data: { plazaId: TEST_PLAZA_ID, title: "10% off", description: "Descuento", type: "DISCOUNT", value: "10%", expiresAt },
  });
  return prisma.userCoupon.create({ data: { plazaId: TEST_PLAZA_ID, userId, couponId: coupon.id } });
}

describe("coupons", () => {
  it("redeems an active coupon only once", async () => {
    const { token, userId } = await registerUser();
    const uc = await giveCoupon(userId);

    const first = await api().post(`/coupons/${uc.id}/redeem`).set(bearer(token));
    expect(first.status).toBe(200);
    expect(first.body.status).toBe("REDEEMED");

    const again = await api().post(`/coupons/${uc.id}/redeem`).set(bearer(token));
    expect(again.status).toBe(400);
  });

  it("allows only one success when the same coupon is redeemed twice at once", async () => {
    const { token, userId } = await registerUser();
    const uc = await giveCoupon(userId);

    const results = await Promise.all(
      Array.from({ length: 5 }, () => api().post(`/coupons/${uc.id}/redeem`).set(bearer(token)))
    );
    expect(results.filter((r) => r.status === 200)).toHaveLength(1);
  });

  it("refuses expired coupons and other members' coupons", async () => {
    const { token, userId } = await registerUser("ana@test.com");
    const { token: otherToken } = await registerUser("luis@test.com");
    const expired = await giveCoupon(userId, new Date(Date.now() - 1000));
    const valid = await giveCoupon(userId);

    expect((await api().post(`/coupons/${expired.id}/redeem`).set(bearer(token))).status).toBe(400);
    expect((await api().post(`/coupons/${valid.id}/redeem`).set(bearer(otherToken))).status).toBe(404);
  });
});

describe("retailer promotions", () => {
  it("counts only unexpired promotions as active and tells the plaza's calendar day", async () => {
    const store = await createStore();
    const token = await createRetailer(store.id);
    const retailer = await prisma.retailer.findFirstOrThrow({ where: { storeId: store.id } });
    const base = { plazaId: TEST_PLAZA_ID, storeId: store.id, retailerId: retailer.id, description: "Prueba", pointsCost: 10 };
    // End of May 20, 2099 in Mexico City is already May 21 in UTC.
    await prisma.promotion.create({ data: { ...base, title: "Vigente", expiresAt: new Date("2099-05-21T05:59:59Z") } });
    await prisma.promotion.create({ data: { ...base, title: "Vencida", expiresAt: new Date("2020-01-01T05:59:59Z") } });
    const res = await api().get("/retailer/analytics").set(bearer(token)).expect(200);
    expect(res.body.activePromotions).toBe(1);
    const { data } = await runTool({ role: "retailer", actorId: retailer.id, plazaId: TEST_PLAZA_ID }, "get_my_promotions", {});
    expect(data).toEqual(expect.arrayContaining([
      expect.objectContaining({ title: "Vigente", status: "activa", expiresAt: "2099-05-20" }),
      expect.objectContaining({ title: "Vencida", status: "vencida" }),
    ]));
  });

  it("lets a retailer create and pause only their own promotions", async () => {
    const { createRetailer } = await import("./helpers");
    const storeA = await createStore();
    const storeB = await createStore();
    const tokenA = await createRetailer(storeA.id, "a@test.com");
    const tokenB = await createRetailer(storeB.id, "b@test.com");

    const created = await api()
      .post("/retailer/promotions")
      .set(bearer(tokenA))
      .send({ title: "2x1", description: "Promo", pointsCost: 500, expiresAt: "2027-01-01" });
    expect(created.status).toBe(201);

    const list = await api().get("/retailer/promotions").set(bearer(tokenA));
    expect(list.body).toHaveLength(1);

    const othersPatch = await api().patch(`/retailer/promotions/${created.body.id}`).set(bearer(tokenB)).send({ active: false });
    expect(othersPatch.status).toBe(404);

    const ownPatch = await api().patch(`/retailer/promotions/${created.body.id}`).set(bearer(tokenA)).send({ active: false });
    expect(ownPatch.body.active).toBe(false);
  });
});
