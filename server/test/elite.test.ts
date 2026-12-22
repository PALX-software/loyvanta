import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { prisma } from "../src/lib/prisma";
import { MAX_POINTS } from "../src/lib/points";
import { api, bearer, createRetailer, createStore, registerUser, resetDb } from "./helpers";

beforeEach(resetDb);
afterAll(() => prisma.$disconnect());

async function setup(subscriptionStatus = "ACTIVE", pointsPerUnit = 1) {
  const member = await registerUser();
  const user = await prisma.user.update({ where: { id: member.userId }, data: { subscriptionStatus } });
  const store = await createStore({ pointsPerUnit });
  const retailerToken = await createRetailer(store.id);
  const award = (body: Record<string, unknown>) =>
    api().post("/retailer/points/award").set(bearer(retailerToken)).send({ memberCode: user.memberCode, ...body });
  return { ...member, memberCode: user.memberCode, store, award };
}

describe("Loyvanta Elite 2x on purchases", () => {
  it("credits double points to an active Elite member and records the multiplier", async () => {
    const { token, userId, memberCode, store, award } = await setup("ACTIVE", 2);

    const res = await award({ amountSpent: 1300.5, ticketReference: "E-1" }).expect(200);
    expect(res.body).toEqual({
      member: { name: "Ana", memberCode, tier: "GOLD" },
      pointsEarned: 5202,
      totalPoints: 5202,
      tier: "GOLD",
    });
    // The retailer response does not reveal anything new about the member.
    expect(JSON.stringify(res.body)).not.toMatch(/@|subscription|elite|multiplier/i);

    const txs = await prisma.pointsTransaction.findMany({ where: { userId } });
    expect(txs).toHaveLength(1);
    expect(txs[0]).toMatchObject({ amount: 5202, multiplier: 2, type: "EARN", storeId: store.id, amountSpent: 1300.5 });

    const history = await api().get("/wallet/history").set(bearer(token)).expect(200);
    expect(history.body).toMatchObject([{ amount: 5202, multiplier: 2, description: "Compra en tienda" }]);
  });

  it.each(["NONE", "CANCELED", "PAST_DUE"])("credits single points when the subscription is %s", async (status) => {
    const { userId, award } = await setup(status, 2);

    const res = await award({ amountSpent: 100 }).expect(200);
    expect(res.body).toMatchObject({ pointsEarned: 200, totalPoints: 200 });
    const tx = await prisma.pointsTransaction.findFirstOrThrow({ where: { userId } });
    expect(tx).toMatchObject({ amount: 200, multiplier: 1 });
  });

  it("uses the subscription status at the moment the points are credited", async () => {
    const { userId, award } = await setup("NONE");

    await award({ amountSpent: 100 }).expect(200);
    await prisma.user.update({ where: { id: userId }, data: { subscriptionStatus: "ACTIVE" } });
    await award({ amountSpent: 100 }).expect(200);
    await prisma.user.update({ where: { id: userId }, data: { subscriptionStatus: "CANCELED" } });
    await award({ amountSpent: 100 }).expect(200);

    const txs = await prisma.pointsTransaction.findMany({ where: { userId }, orderBy: { createdAt: "asc" } });
    expect(txs.map((t) => [t.amount, t.multiplier])).toEqual([[100, 1], [200, 2], [100, 1]]);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: userId } })).points).toBe(400);
  });

  it("does not double location check-ins for Elite members", async () => {
    const { token, userId } = await setup("ACTIVE", 2);
    const res = await api().post("/points/checkin").set(bearer(token)).send({ latitude: 19.44, longitude: -99.2 });
    expect(res.body).toMatchObject({ checkedIn: true, pointsEarned: 20, totalPoints: 20 });
    expect(await prisma.pointsTransaction.findFirstOrThrow({ where: { userId } })).toMatchObject({ amount: 20, multiplier: 1 });
  });

  it("does not double reward claims (redemptions) for Elite members", async () => {
    const { token, userId, store, award } = await setup("ACTIVE");
    await award({ amountSpent: 1000 }).expect(200);
    const coupon = await prisma.coupon.create({
      data: {
        title: "Regalo", description: "x", type: "PERK", value: "1", storeId: store.id,
        pointsCost: 500, expiresAt: new Date(Date.now() + 86400000),
      },
    });
    const claim = await api().post(`/wallet/rewards/${coupon.id}/claim`).set(bearer(token)).send({ pointsCost: 500 }).expect(201);
    expect(claim.body.points).toBe(1500);
    const redeem = await prisma.pointsTransaction.findFirstOrThrow({ where: { userId, type: "REDEEM" } });
    expect(redeem).toMatchObject({ amount: -500, multiplier: 1 });
  });

  it("keeps concurrent purchases exact for Elite members", async () => {
    const { userId, award } = await setup("ACTIVE");
    const results = await Promise.all(Array.from({ length: 10 }, (_, i) => award({ amountSpent: 100, ticketReference: `C-${i}` })));
    expect(results.map((r) => r.status)).toEqual(Array(10).fill(200));
    expect((await prisma.user.findUniqueOrThrow({ where: { id: userId } })).points).toBe(2000);
    expect(await prisma.pointsTransaction.count({ where: { userId, multiplier: 2 } })).toBe(10);
  });

  it("still credits a duplicated receipt only once for Elite members", async () => {
    const { userId, award } = await setup("ACTIVE");
    const results = await Promise.all([award({ amountSpent: 50, ticketReference: "D-1" }), award({ amountSpent: 50, ticketReference: " d-1 " })]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    await award({ amountSpent: 50, ticketReference: "D-1" }).expect(409, { error: "Ticket ya registrado" });
    expect((await prisma.user.findUniqueOrThrow({ where: { id: userId } })).points).toBe(100);
    expect(await prisma.pointsTransaction.count()).toBe(1);
  });

  it("rejects an Elite purchase whose doubled points would exceed the balance limit, without crediting", async () => {
    const { userId, award } = await setup("ACTIVE");
    await prisma.user.update({ where: { id: userId }, data: { points: MAX_POINTS - 15 } });
    // 10 base points would fit, but the Elite credit is 20.
    await award({ amountSpent: 10, ticketReference: "L-1" }).expect(409, { error: "El saldo excedería el límite permitido" });
    expect(await prisma.pointsTransaction.count()).toBe(0);
    await award({ amountSpent: 7, ticketReference: "L-1" }).expect(200);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: userId } })).points).toBe(MAX_POINTS - 1);
  });
});

describe("Elite on the demo self-scan", () => {
  afterEach(() => {
    delete process.env.ALLOW_SELF_SCAN;
  });

  it("applies 2x since it simulates a purchase", async () => {
    process.env.ALLOW_SELF_SCAN = "true";
    const { token } = await setup("ACTIVE");
    const res = await api().post("/points/scan").set(bearer(token)).send({ amount: 100 }).expect(200);
    expect(res.body).toMatchObject({ pointsEarned: 200, totalPoints: 200 });
  });

  it("answers 409 (not 500) when the doubled purchase would not fit in the balance column", async () => {
    // Only reachable with a legacy store rate set before retailers lost that permission.
    const { userId, award } = await setup("ACTIVE", 20000);
    await award({ amountSpent: 100000 }).expect(409);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: userId } })).points).toBe(0);
    expect(await prisma.pointsTransaction.count()).toBe(0);
  });
});
