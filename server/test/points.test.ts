import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { prisma } from "../src/lib/prisma";
import { api, bearer, createStore, registerUser, resetDb } from "./helpers";

beforeEach(resetDb);
afterAll(() => prisma.$disconnect());

describe("points", () => {
  it("scan adds points, records a transaction and upgrades the tier", async () => {
    const { token, userId } = await registerUser();

    const res = await api().post("/points/scan").set(bearer(token)).send({ amount: 5200 });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ pointsEarned: 5200, totalPoints: 5200, tier: "GOLD" });

    const wallet = await api().get("/wallet").set(bearer(token));
    expect(wallet.body).toMatchObject({ points: 5200, tier: "GOLD", nextTier: "PLATINUM", pointsToNext: 9800 });

    const txs = await prisma.pointsTransaction.findMany({ where: { userId } });
    expect(txs).toHaveLength(1);
  });

  it("does not lose points when several scans arrive at the same time", async () => {
    const { token, userId } = await registerUser();

    await Promise.all(
      Array.from({ length: 10 }, () => api().post("/points/scan").set(bearer(token)).send({ amount: 100 }))
    );

    const user = await prisma.user.findUniqueOrThrow({ where: { id: userId } });
    expect(user.points).toBe(1000);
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
