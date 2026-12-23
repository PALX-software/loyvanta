import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { eliteWhere, isEliteNow, notEliteWhere } from "../src/lib/elite";
import { prisma } from "../src/lib/prisma";
import { awardPoints, MAX_POINTS } from "../src/lib/points";
import { api, bearer, createRetailer, createStore, registerUser, resetDb, TEST_PLAZA_ID } from "./helpers";

const DAY = 24 * 60 * 60 * 1000;
// Elite needs a paid-through date that has not passed.
const paidThrough = () => new Date(Date.now() + 30 * DAY);

beforeEach(resetDb);
afterAll(() => prisma.$disconnect());

async function setup(subscriptionStatus = "ACTIVE", pointsPerUnit = 1) {
  const member = await registerUser();
  const user = await prisma.user.update({ where: { id: member.userId }, data: { subscriptionStatus, subscriptionRenewsAt: paidThrough() } });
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
      data: { plazaId: TEST_PLAZA_ID,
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
    await award({ amountSpent: 50, ticketReference: "D-1" }).expect(409, { error: "Ticket ya registrado", code: "TICKET_DUPLICATE" });
    expect((await prisma.user.findUniqueOrThrow({ where: { id: userId } })).points).toBe(100);
    expect(await prisma.pointsTransaction.count()).toBe(1);
  });

  it("rejects an Elite purchase whose doubled points would exceed the balance limit, without crediting", async () => {
    const { userId, award } = await setup("ACTIVE");
    await prisma.user.update({ where: { id: userId }, data: { points: MAX_POINTS - 15 } });
    // 10 base points would fit, but the Elite credit is 20.
    await award({ amountSpent: 10, ticketReference: "L-1" }).expect(409, { error: "El saldo excedería el límite permitido", code: "BALANCE_LIMIT" });
    expect(await prisma.pointsTransaction.count()).toBe(0);
    await award({ amountSpent: 7, ticketReference: "L-1" }).expect(200);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: userId } })).points).toBe(MAX_POINTS - 1);
  });
});

describe("Elite needs a paid-through date that has not passed", () => {
  afterEach(() => vi.useRealTimers());

  it("stops the 2x when no renewal is confirmed: 60 days without any webhook credits 1x", async () => {
    const { userId } = await setup("ACTIVE");
    const purchase = () => awardPoints(TEST_PLAZA_ID, userId, 100, "Compra en tienda", { purchase: true });
    expect((await purchase()).pointsEarned).toBe(200);
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.now() + 60 * DAY);
    expect((await purchase()).pointsEarned).toBe(100);
    const txs = await prisma.pointsTransaction.findMany({ where: { userId }, orderBy: { createdAt: "asc" } });
    expect(txs.map((t) => t.multiplier)).toEqual([2, 1]);
  });

  it("keeps the 2x during a 3-day grace after the renewal date, then ends it", async () => {
    const { userId, award } = await setup("ACTIVE");
    const renewsAt = new Date(Date.now() + DAY);
    await prisma.user.update({ where: { id: userId }, data: { subscriptionRenewsAt: renewsAt } });
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(renewsAt.getTime() + 2 * DAY);
    expect((await award({ amountSpent: 10, ticketReference: "G-1" }).expect(200)).body.pointsEarned).toBe(20);
    vi.setSystemTime(renewsAt.getTime() + 3 * DAY + 1000);
    expect((await award({ amountSpent: 10, ticketReference: "G-2" }).expect(200)).body.pointsEarned).toBe(10);
  });

  it("an ACTIVE status without any paid-through date is not Elite", async () => {
    const { userId, award } = await setup("ACTIVE");
    await prisma.user.update({ where: { id: userId }, data: { subscriptionRenewsAt: null } });
    expect((await award({ amountSpent: 10 }).expect(200)).body.pointsEarned).toBe(10);
  });

  it("isEliteNow, eliteWhere and notEliteWhere agree on every case", async () => {
    const { userId } = await setup("ACTIVE");
    const now = new Date();
    const cases = [
      ["ACTIVE", false, null], ["ACTIVE", false, 10 * DAY], ["ACTIVE", false, -2 * DAY], ["ACTIVE", false, -4 * DAY],
      ["ACTIVE", true, DAY], ["ACTIVE", true, -DAY], ["ACTIVE", true, null], ["PAST_DUE", false, 10 * DAY], ["CANCELED", true, DAY],
    ] as const;
    for (const [status, cancel, offset] of cases) {
      const fields = {
        subscriptionStatus: status,
        subscriptionCancelAtPeriodEnd: cancel,
        subscriptionRenewsAt: offset === null ? null : new Date(now.getTime() + offset),
      };
      await prisma.user.update({ where: { id: userId }, data: fields });
      const elite = await prisma.user.count({ where: { id: userId, ...eliteWhere(now) } });
      const notElite = await prisma.user.count({ where: { id: userId, ...notEliteWhere(now) } });
      expect([elite, notElite]).toEqual(isEliteNow(fields, now) ? [1, 0] : [0, 1]);
    }
  });
});

describe("Elite balance column limits", () => {
  it("answers 409 (not 500) when the doubled purchase would not fit in the balance column", async () => {
    // Only reachable with a legacy store rate set before retailers lost that permission.
    const { userId, award } = await setup("ACTIVE", 20000);
    await award({ amountSpent: 100000 }).expect(409);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: userId } })).points).toBe(0);
    expect(await prisma.pointsTransaction.count()).toBe(0);
  });
});
