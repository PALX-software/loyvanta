import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { prisma } from "../src/lib/prisma";
import { api, bearer, createRetailer, createStore, registerUser, resetDb, TEST_PLAZA_ID } from "./helpers";

beforeEach(resetDb);
afterAll(() => prisma.$disconnect());

describe("points", () => {
  describe("retailer award (/retailer/points/award)", () => {
    async function setup(pointsPerUnit = 1) {
      const member = await registerUser();
      const wallet = await api().get("/wallet").set(bearer(member.token));
      const store = await createStore({ pointsPerUnit });
      const retailerToken = await createRetailer(store.id);
      return { ...member, memberCode: wallet.body.memberCode as string, store, retailerToken };
    }

    it("awards points from the store's pointsPerUnit, records the purchase and upgrades the tier", async () => {
      const { token, userId, memberCode, store, retailerToken } = await setup(2);

      const res = await api()
        .post("/retailer/points/award")
        .set(bearer(retailerToken))
        .send({ memberCode, amountSpent: 2600.4 });
      expect(res.status).toBe(200);
      expect(res.body).toEqual({
        member: { name: "Ana", memberCode, tier: "GOLD" },
        pointsEarned: 5201,
        totalPoints: 5201,
        tier: "GOLD",
      });
      expect(JSON.stringify(res.body)).not.toContain("@");

      const wallet = await api().get("/wallet").set(bearer(token));
      expect(wallet.body).toMatchObject({ points: 5201, tier: "GOLD" });

      const txs = await prisma.pointsTransaction.findMany({ where: { userId } });
      expect(txs).toHaveLength(1);
      expect(txs[0]).toMatchObject({ amount: 5201, type: "EARN", storeId: store.id, amountSpent: 2600.4 });
    });

    it("accepts the member code in lower case", async () => {
      const { memberCode, retailerToken } = await setup();

      const res = await api()
        .post("/retailer/points/award")
        .set(bearer(retailerToken))
        .send({ memberCode: ` ${memberCode.toLowerCase()} `, amountSpent: 100 });
      expect(res.status).toBe(200);
      expect(res.body.pointsEarned).toBe(100);
    });

    it("does not lose points when several purchases are registered at the same time", async () => {
      const { userId, memberCode, retailerToken } = await setup();

      const results = await Promise.all(
        Array.from({ length: 10 }, () =>
          api().post("/retailer/points/award").set(bearer(retailerToken)).send({ memberCode, amountSpent: 100 })
        )
      );
      expect(results.map((r) => r.status)).toEqual(Array(10).fill(200));

      const user = await prisma.user.findUniqueOrThrow({ where: { id: userId } });
      expect(user.points).toBe(1000);
      expect(await prisma.pointsTransaction.count({ where: { userId } })).toBe(10);
    });

    it("is forbidden for member tokens", async () => {
      const { token, memberCode } = await setup();

      const res = await api().post("/retailer/points/award").set(bearer(token)).send({ memberCode, amountSpent: 5000 });
      expect(res.status).toBe(403);
    });

    it("returns 404 for an unknown member code", async () => {
      const { retailerToken } = await setup();

      const res = await api()
        .post("/retailer/points/award")
        .set(bearer(retailerToken))
        .send({ memberCode: "EV-0000-XXX", amountSpent: 100 });
      expect(res.status).toBe(404);
    });

    it("rejects invalid amounts", async () => {
      const { userId, memberCode, retailerToken } = await setup();

      for (const amountSpent of [0, -50, 100001, "100"]) {
        const res = await api().post("/retailer/points/award").set(bearer(retailerToken)).send({ memberCode, amountSpent });
        expect(res.status).toBe(400);
      }
      expect(await prisma.pointsTransaction.count({ where: { userId } })).toBe(0);
    });
  });

  it("check-in awards points near a store, then enforces the cooldown", async () => {
    const { token } = await registerUser();
    await createStore({ latitude: 19.44, longitude: -99.2, pointsPerUnit: 2 });
    const here = { latitude: 19.44, longitude: -99.2 };

    const first = await api().post("/points/checkin").set(bearer(token)).send(here);
    expect(first.body).toMatchObject({ checkedIn: true, pointsEarned: 20, totalPoints: 20 });

    const second = await api().post("/points/checkin").set(bearer(token)).send(here);
    expect(second.body).toMatchObject({ checkedIn: false, reason: "COOLDOWN" });
  });

  it("check-in is refused when far from every store", async () => {
    const { token } = await registerUser();
    await createStore({ latitude: 19.44, longitude: -99.2 });

    const res = await api().post("/points/checkin").set(bearer(token)).send({ latitude: 19.5, longitude: -99.2 });
    expect(res.body).toMatchObject({ checkedIn: false, reason: "OUT_OF_RANGE" });
  });
});

describe("points have no expiry process", () => {
  it("the wallet never warns about points about to expire, however old the earn", async () => {
    const { token, userId } = await registerUser();
    const createdAt = new Date(Date.now() - 350 * 24 * 60 * 60 * 1000);
    await prisma.pointsTransaction.create({ data: { plazaId: TEST_PLAZA_ID, userId, amount: 500, type: "EARN", description: "Compra", createdAt } });
    await prisma.user.update({ where: { id: userId }, data: { points: 500 } });
    const res = await api().get("/wallet").set(bearer(token));
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ points: 500, expiringPoints: null, expiringInDays: null });
  });
});

describe("the membership does not expire", () => {
  it("the wallet reports since when the person is a member (validUntil stays only for older app versions)", async () => {
    const { token, userId } = await registerUser();
    const memberSince = new Date("2025-03-14T18:00:00.000Z");
    await prisma.user.update({ where: { id: userId }, data: { memberSince } });
    const res = await api().get("/wallet").set(bearer(token));
    expect(res.status).toBe(200);
    expect(res.body.memberSince).toBe(memberSince.toISOString());
    expect(typeof res.body.validUntil).toBe("string");
  });
});
