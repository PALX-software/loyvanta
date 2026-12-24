import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { prisma } from "../src/lib/prisma";
import { api, bearer, createAdmin, createRetailer, createStore, redeemCoupon, registerUser, resetDb, TEST_PLAZA_ID } from "./helpers";

beforeEach(resetDb);
afterAll(() => prisma.$disconnect());

async function memberWithBalance(points: number) {
  const member = await registerUser();
  await prisma.user.update({ where: { id: member.userId }, data: { points } });
  return member;
}

function reward(pointsCost: number | null = 100, expiresAt = new Date(Date.now() + 86400000), storeId?: string) {
  return prisma.coupon.create({
    data: { plazaId: TEST_PLAZA_ID, title: "Café", description: "Una bebida", type: "PERK", value: "1", pointsCost, expiresAt, storeId },
  });
}

function claim(token: string, id: string, pointsCost = 100) {
  return api().post(`/wallet/rewards/${id}/claim`).set(bearer(token)).send({ pointsCost });
}

async function expectAccount(userId: string, points: number, claims: number) {
  const member = await prisma.user.findUniqueOrThrow({ where: { id: userId } });
  expect(member.points).toBe(points);
  expect(await prisma.userCoupon.count({ where: { userId } })).toBe(claims);
  expect(await prisma.pointsTransaction.count({ where: { userId, type: "REDEEM" } })).toBe(claims);
}

describe("claiming catalog rewards", () => {
  it("requires an authenticated member and explicit confirmation of the current price", async () => {
    const { token, userId } = await memberWithBalance(500);
    const { id } = await reward();
    const path = `/wallet/rewards/${id}/claim`;
    await api().post(path).send({ pointsCost: 100 }).expect(401);
    await claim(await createAdmin(), id).expect(403);
    await claim(await createRetailer((await createStore()).id), id).expect(403);
    for (const body of [{}, { pointsCost: -1 }, { pointsCost: 1.2 }, { pointsCost: 100, userId }]) {
      await api().post(path).set(bearer(token)).send(body).expect(400);
    }
    await claim(token, id, 1).expect(409);
    await expectAccount(userId, 500, 0);
  });

  it("excludes expired, non-catalog and inactive-store coupons even on direct requests", async () => {
    const { token, userId } = await memberWithBalance(500);
    const store = await createStore();
    await prisma.store.update({ where: { id: store.id }, data: { active: false } });
    const expired = await reward(100, new Date(Date.now() - 1000));
    for (const coupon of [expired, await reward(null), await reward(0), await reward(100, undefined, store.id)]) {
      await claim(token, coupon.id).expect(404);
    }
    await api().get("/wallet/rewards").set(bearer(token)).expect(200, []);
    await expectAccount(userId, 500, 0);

    await prisma.userCoupon.create({ data: { plazaId: TEST_PLAZA_ID, userId, couponId: expired.id } });
    const wallet = await api().get("/wallet").set(bearer(token)).expect(200);
    expect(wallet.body.activeCoupons).toEqual([]);
    const coupons = await api().get("/coupons").set(bearer(token)).expect(200);
    expect(coupons.body).toMatchObject([{ status: "EXPIRED" }]);
  });

  it("rolls back duplicate debits, including a retry after the coupon was used", async () => {
    const { token, userId } = await memberWithBalance(500);
    const { id } = await reward();
    const results = await Promise.all([claim(token, id), claim(token, id), claim(token, id)]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 409, 409]);
    const issued = results.find((r) => r.status === 201)!.body;
    expect((await redeemCoupon(token, issued.id, await createRetailer((await createStore()).id))).status).toBe(200);
    await claim(token, id).expect(409);
    await expectAccount(userId, 400, 1);
  });

  it("never overspends a balance shared by two simultaneous claims for different rewards", async () => {
    const { token, userId } = await memberWithBalance(100);
    const first = await reward();
    const second = await reward();
    const results = await Promise.all([claim(token, first.id), claim(token, second.id)]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
    await expectAccount(userId, 0, 1);
  });
});

it("keeps member balances, coupon lists and history private from other roles and members", async () => {
  const { token } = await memberWithBalance(500);
  const other = await registerUser("otro@test.com");
  const issued = await claim(token, (await reward()).id).expect(201);
  const path = `/coupons/${issued.body.id}/code`;
  for (const nonMember of [await createAdmin(), await createRetailer((await createStore()).id)]) {
    for (const route of ["/wallet", "/wallet/history", "/wallet/rewards", "/coupons"]) {
      await api().get(route).set(bearer(nonMember)).expect(403);
    }
    await api().post(path).set(bearer(nonMember)).expect(403);
  }
  await api().get("/wallet/history").set(bearer(other.token)).expect(200, []);
  await api().get("/coupons").set(bearer(other.token)).expect(200, []);
  await api().post(path).set(bearer(other.token)).expect(404);
  await api().post(path).set(bearer(token)).expect(200);
});

describe("the tier follows the current balance (as the copy says)", () => {
  it("drops from Gold to Silver when a redemption leaves the balance below 5,000", async () => {
    const { token, userId } = await memberWithBalance(5050);
    await prisma.user.update({ where: { id: userId }, data: { tier: "GOLD" } });
    const { id } = await reward(100);
    const res = await claim(token, id).expect(201);
    expect(res.body).toMatchObject({ points: 4950, tier: "SILVER" });
    expect((await prisma.user.findUniqueOrThrow({ where: { id: userId } })).tier).toBe("SILVER");
  });
});
