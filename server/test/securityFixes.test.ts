import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { prisma } from "../src/lib/prisma";
import { api, bearer, createAdmin, createRetailer, createStore, registerUser, resetDb } from "./helpers";

beforeEach(resetDb);
afterAll(() => prisma.$disconnect());

async function memberWithCode(email = "ana@test.com") {
  const member = await registerUser(email);
  const wallet = await api().get("/wallet").set(bearer(member.token));
  return { ...member, memberCode: wallet.body.memberCode as string };
}

describe("points rate is set only by the plaza admin", () => {
  it("rejects a retailer changing its own pointsPerUnit and keeps the original rate", async () => {
    const store = await createStore({ pointsPerUnit: 2 });
    const retailerToken = await createRetailer(store.id);
    const { memberCode } = await memberWithCode();

    const patch = await api().patch("/retailer/store").set(bearer(retailerToken)).send({ pointsPerUnit: 1_000_000 });
    expect(patch.status).toBe(400);
    expect(patch.body.error).toMatch(/administración/);
    expect((await prisma.store.findUniqueOrThrow({ where: { id: store.id } })).pointsPerUnit).toBe(2);

    const award = await api().post("/retailer/points/award").set(bearer(retailerToken)).send({ memberCode, amountSpent: 100 });
    expect(award.status).toBe(200);
    expect(award.body.pointsEarned).toBe(200);
  });

  it("still lets a retailer update its profile fields", async () => {
    const store = await createStore();
    const retailerToken = await createRetailer(store.id);
    const res = await api().patch("/retailer/store").set(bearer(retailerToken)).send({ tagline: "Nueva" });
    expect(res.status).toBe(200);
    expect(res.body.tagline).toBe("Nueva");
  });

  it("bounds the admin rate between 0 and 10", async () => {
    const adminToken = await createAdmin();
    const store = await createStore();

    for (const pointsPerUnit of [11, 1_000_000, 0, -1]) {
      const patch = await api().patch(`/admin/stores/${store.id}`).set(bearer(adminToken)).send({ pointsPerUnit });
      expect(patch.status).toBe(400);
      const create = await api().post("/admin/stores").set(bearer(adminToken)).send({ name: "Otra", category: "Moda", pointsPerUnit });
      expect(create.status).toBe(400);
    }
    const ok = await api().patch(`/admin/stores/${store.id}`).set(bearer(adminToken)).send({ pointsPerUnit: 10 });
    expect(ok.status).toBe(200);
    expect(ok.body.pointsPerUnit).toBe(10);
  });
});
