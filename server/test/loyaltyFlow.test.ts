import { afterAll, beforeEach, expect, it } from "vitest";
import { prisma } from "../src/lib/prisma";
import { api, bearer, createRetailer, createStore, registerUser, resetDb, TEST_PLAZA_ID } from "./helpers";

beforeEach(resetDb);
afterAll(() => prisma.$disconnect());

it("unlocks a reward with a retailer purchase and spends the points only when claiming it", async () => {
  const store = await createStore({ pointsPerUnit: 2 });
  const retailer = bearer(await createRetailer(store.id));
  const member = bearer((await registerUser()).token);
  const coupon = await prisma.coupon.create({
    data: { plazaId: TEST_PLAZA_ID,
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
  const { body: shown } = await api().post(`/coupons/${claim.body.id}/code`).set(member).expect(200);
  await api().post("/retailer/coupons/redeem").set(retailer).send({ code: shown.code }).expect(200);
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

it("credits a receipt only once per store across concurrent submissions and members", async () => {
  const store = await createStore();
  const retailer = await createRetailer(store.id);
  const ana = await registerUser();
  const other = await registerUser("otro@test.com");
  const wallet = async (token: string) => (await api().get("/wallet").set(bearer(token)).expect(200)).body;
  const { memberCode } = await wallet(ana.token);
  const submit = (token: string, ticketReference: string, code = memberCode) =>
    api().post("/retailer/points/award").set(bearer(token)).send({ memberCode: code, amountSpent: 20.35, ticketReference });

  const results = await Promise.all([submit(retailer, " A-101 "), submit(retailer, "a-101")]);
  expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
  await submit(retailer, "A-101", (await wallet(other.token)).memberCode).expect(409, { error: "Ticket ya registrado", code: "TICKET_DUPLICATE" });
  expect((await wallet(ana.token)).points).toBe(20);
  expect((await wallet(other.token)).points).toBe(0);
  expect(await prisma.pointsTransaction.count()).toBe(1);

  const secondRetailer = await createRetailer((await createStore()).id, "shop2@test.com");
  await submit(secondRetailer, "A-101").expect(200);
  expect((await wallet(ana.token)).points).toBe(40);
});

it("rejects invalid purchases and rolls back a receipt when the balance cannot be credited", async () => {
  const store = await createStore();
  const retailer = await createRetailer(store.id);
  const { userId } = await registerUser();
  const { memberCode } = await prisma.user.update({ where: { id: userId }, data: { points: 2147483640 } });
  const submit = (amountSpent: number, ticketReference = "A-500") =>
    api().post("/retailer/points/award").set(bearer(retailer)).send({ memberCode, amountSpent, ticketReference });
  await submit(20.123).expect(400);
  await submit(1, "  ").expect(400);
  await submit(1, "x".repeat(65)).expect(400);
  await submit(10).expect(409, { error: "El saldo excedería el límite permitido", code: "BALANCE_LIMIT" });
  await prisma.store.update({ where: { id: store.id }, data: { active: false } });
  await submit(1).expect(403, { error: "Tu local está desactivado. Comunícate con la administración de tu plaza.", code: "STORE_INACTIVE" });
  expect(await prisma.pointsTransaction.count()).toBe(0);
  await prisma.store.update({ where: { id: store.id }, data: { active: true } });
  await submit(1).expect(200);
});
