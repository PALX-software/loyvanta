import { afterAll, beforeEach, expect, it } from "vitest";
import { prisma } from "../src/lib/prisma";
import { api, bearer, createAdmin, createRetailer, createStore, redeemCoupon, registerUser, resetDb } from "./helpers";

beforeEach(resetDb);
afterAll(() => prisma.$disconnect());

const inDays = (days: number) => new Date(Date.now() + days * 86400000);

async function member(points: number, email?: string) {
  const account = await registerUser(email);
  await prisma.user.update({ where: { id: account.userId }, data: { points } });
  return account;
}

/** A store with its retailer and one promotion published through the API. */
async function publish(pointsCost = 100) {
  const store = await createStore();
  const retailer = await createRetailer(store.id);
  const { body } = await api().post("/retailer/promotions").set(bearer(retailer))
    .send({ title: "2x1 en café", description: "En bebidas calientes", pointsCost, expiresAt: inDays(5).toISOString() }).expect(201);
  return { store, retailer, id: body.id as string, rewardId: `promo_${body.id}` };
}

const catalog = async (token: string) => (await api().get("/wallet/rewards").set(bearer(token)).expect(200)).body;
const claim = (token: string, rewardId: string, pointsCost = 100) =>
  api().post(`/wallet/rewards/${rewardId}/claim`).set(bearer(token)).send({ pointsCost });

async function expectUntouched(userId: string, points: number) {
  expect((await prisma.user.findUniqueOrThrow({ where: { id: userId } })).points).toBe(points);
  expect(await prisma.userCoupon.count({ where: { userId } })).toBe(0);
  expect(await prisma.promotionRedemption.count({ where: { userId } })).toBe(0);
  expect(await prisma.pointsTransaction.count({ where: { userId } })).toBe(0);
}

async function expectClaimed(userId: string, points: number) {
  expect((await prisma.user.findUniqueOrThrow({ where: { id: userId } })).points).toBe(points);
  expect(await prisma.userCoupon.count({ where: { userId } })).toBe(1);
  expect(await prisma.promotionRedemption.count({ where: { userId } })).toBe(1);
  expect(await prisma.pointsTransaction.count({ where: { userId, type: "REDEEM" } })).toBe(1);
}

it("shows a retailer's promotion, exchanges it for points and leaves a usable coupon", async () => {
  const { token, userId } = await member(250);
  const { store, retailer, rewardId } = await publish();
  expect(await catalog(token)).toMatchObject([
    { id: rewardId, title: "2x1 en café", store: store.name, pointsCost: 100, pointsToUnlock: 0, unlocked: true },
  ]);

  const { body } = await claim(token, rewardId).expect(201);
  expect(body).toMatchObject({ couponId: rewardId, points: 150 });
  expect(await catalog(token)).toEqual([]);

  const wallet = await api().get("/wallet").set(bearer(token)).expect(200);
  expect(wallet.body.activeCoupons).toMatchObject([{ id: body.id, title: "2x1 en café", store: store.name }]);
  const history = await api().get("/wallet/history").set(bearer(token)).expect(200);
  expect(history.body).toMatchObject([{ amount: -100, type: "REDEEM", description: "Canje: 2x1 en café", store: store.name }]);

  // The retailer and the plaza see the exchange.
  const analytics = await api().get("/retailer/analytics").set(bearer(retailer)).expect(200);
  expect(analytics.body).toMatchObject({ promotionRedemptions: 1, pointsRedeemed: 100 });
  const admin = await createAdmin();
  const metrics = await api().get("/admin/metrics").set(bearer(admin)).expect(200);
  expect(metrics.body).toMatchObject({ pointsRedeemed: 100 });
  const campaigns = await api().get("/admin/promotions").set(bearer(admin)).expect(200);
  expect(campaigns.body).toMatchObject([{ redemptions: 1 }]);

  expect((await redeemCoupon(token, body.id, retailer)).status).toBe(200);
  const retry = await claim(token, rewardId).expect(409);
  expect(retry.body.error).toContain("Ya obtuviste");
  await expectClaimed(userId, 150);
});

it("rejects paused, expired, inactive-store and unknown promotions without charging", async () => {
  const { token, userId } = await member(500);
  const { store, id, rewardId } = await publish();
  const set = (data: { active?: boolean; expiresAt?: Date }) => prisma.promotion.update({ where: { id }, data });

  await set({ active: false });
  await claim(token, rewardId).expect(404);
  expect(await catalog(token)).toEqual([]);
  await set({ active: true, expiresAt: inDays(-1) });
  await claim(token, rewardId).expect(404);
  expect(await catalog(token)).toEqual([]);
  await set({ expiresAt: inDays(5) });
  await prisma.store.update({ where: { id: store.id }, data: { active: false } });
  await claim(token, rewardId).expect(404);
  expect(await catalog(token)).toEqual([]);
  await claim(token, "promo_").expect(404);
  await claim(token, "promo_no-existe").expect(404);
  await expectUntouched(userId, 500);
});

it("requires the current price and enough points", async () => {
  const { token, userId } = await member(99);
  const { rewardId } = await publish();
  expect(await catalog(token)).toMatchObject([{ unlocked: false, pointsToUnlock: 1 }]);
  await claim(token, rewardId, 1).expect(409);
  await claim(token, rewardId).expect(409);
  await expectUntouched(userId, 99);
});

it("charges once when the same member sends the claim several times at once", async () => {
  const { token, userId } = await member(500);
  const { rewardId } = await publish();
  const results = await Promise.all([1, 2, 3].map(() => claim(token, rewardId)));
  expect(results.map((r) => r.status).sort()).toEqual([201, 409, 409]);
  await expectClaimed(userId, 400);
});

it("lets several members make the first claim at the same time", async () => {
  const { rewardId } = await publish();
  const members = await Promise.all([1, 2, 3, 4].map((n) => member(100, `socio${n}@test.com`)));
  const results = await Promise.all(members.map((m) => claim(m.token, rewardId)));
  expect(results.map((r) => r.status)).toEqual([201, 201, 201, 201]);
  expect(await prisma.coupon.count()).toBe(1);
  for (const m of members) await expectClaimed(m.userId, 0);
});

it("keeps an issued coupon usable after the retailer pauses the promotion", async () => {
  const { token } = await member(100);
  const { retailer, id, rewardId } = await publish();
  const { body } = await claim(token, rewardId).expect(201);
  await api().patch(`/retailer/promotions/${id}`).set(bearer(retailer)).send({ active: false }).expect(200);
  expect((await redeemCoupon(token, body.id, retailer)).status).toBe(200);
});

it("rolls everything back when the promotion is paused while the claim waits", async () => {
  const { token, userId } = await member(500);
  const { id, rewardId } = await publish();
  let pending: Promise<{ status: number }> | undefined;
  await prisma.$transaction(async (tx) => {
    // Hold the member's row so the claim stops at its debit, then pause the promotion.
    await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${userId} FOR UPDATE`;
    pending = claim(token, rewardId).then((r) => r);
    await expect.poll(async () => {
      const [{ waiting }] = await prisma.$queryRaw<{ waiting: number }[]>`
        SELECT count(*)::int AS waiting FROM pg_stat_activity
        WHERE datname = current_database() AND wait_event_type = 'Lock'`;
      return waiting;
    }, { timeout: 4000 }).toBeGreaterThan(0);
    await prisma.promotion.update({ where: { id }, data: { active: false } });
  }, { timeout: 10_000 });
  expect((await pending)?.status).toBe(409);
  await expectUntouched(userId, 500);
  expect(await prisma.coupon.count()).toBe(0);
}, 15_000);

it("never lets promotions push the plaza's own rewards out of the catalog", async () => {
  const { token } = await member(0);
  const { store, id } = await publish(1);
  const { retailerId } = await prisma.promotion.findUniqueOrThrow({ where: { id } });
  await prisma.promotion.createMany({
    data: Array.from({ length: 120 }, (_, i) => ({
      plazaId: store.plazaId, retailerId, storeId: store.id, title: `Promo ${i}`, description: "x", pointsCost: 1, expiresAt: inDays(5),
    })),
  });
  const own = await prisma.coupon.create({
    data: { plazaId: store.plazaId, title: "Cena", description: "Para dos", type: "PERK", value: "1", pointsCost: 9000, expiresAt: inDays(5) },
  });
  expect((await catalog(token)).at(-1).id).toBe(own.id);
});

it("lists promotions and plaza rewards together, cheapest first", async () => {
  const { token } = await member(0);
  const { store, rewardId } = await publish(200);
  const data = { plazaId: store.plazaId, title: "Café", description: "Una bebida", type: "PERK", value: "1", expiresAt: inDays(5) };
  const cheap = await prisma.coupon.create({ data: { ...data, pointsCost: 50 } });
  const dear = await prisma.coupon.create({ data: { ...data, pointsCost: 900 } });
  expect((await catalog(token)).map((r: { id: string }) => r.id)).toEqual([cheap.id, rewardId, dear.id]);
});
