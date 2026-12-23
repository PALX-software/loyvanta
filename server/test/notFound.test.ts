import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { prisma } from "../src/lib/prisma";
import { api, bearer, createAdmin, createRetailer, createStore, registerUser, resetDb } from "./helpers";

beforeEach(resetDb);
afterAll(() => prisma.$disconnect());

// Prisma P2025 (record not found) used to map to 401 everywhere, which made clients log out
// on an ordinary missing record. Only a deleted caller account should end the session.
describe("P2025 handling", () => {
  it("PATCH /admin/stores/:id with an unknown id is 404, not 401", async () => {
    const token = await createAdmin();
    const res = await api().patch("/admin/stores/no-existe").set(bearer(token)).send({ active: false });
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: "No encontrado" });
    // The admin session still works.
    await api().get("/admin/stores").set(bearer(token)).expect(200);
  });

  it("keeps 401 when the retailer account behind the token was deleted", async () => {
    const store = await createStore();
    const token = await createRetailer(store.id);
    await api().get("/retailer/me").set(bearer(token)).expect(200);
    await prisma.retailer.deleteMany({});
    const res = await api().get("/retailer/me").set(bearer(token));
    expect(res.status).toBe(401);
    await api().get("/retailer/analytics").set(bearer(token)).expect(401);
  });

  it("keeps 401 when the member account behind the token was deleted", async () => {
    const { token, userId } = await registerUser();
    await api().get("/wallet").set(bearer(token)).expect(200);
    await prisma.user.delete({ where: { id: userId } });
    await api().get("/wallet").set(bearer(token)).expect(401);
    await api().get("/subscription").set(bearer(token)).expect(401);
  });
});
