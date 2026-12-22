import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import app from "../src/app";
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

describe("check-in cooldown under concurrency", () => {
  it("credits exactly one check-in when many arrive at once", async () => {
    const { token, userId } = await registerUser();
    const store = await createStore({ latitude: 19.44, longitude: -99.2, pointsPerUnit: 2 });
    const here = { latitude: 19.44, longitude: -99.2 };

    const results = await Promise.all(
      Array.from({ length: 10 }, () => api().post("/points/checkin").set(bearer(token)).send(here))
    );
    expect(results.map((r) => r.status)).toEqual(Array(10).fill(200));
    const credited = results.filter((r) => r.body.checkedIn);
    expect(credited).toHaveLength(1);
    for (const r of results.filter((r) => !r.body.checkedIn)) {
      expect(r.body).toEqual({
        checkedIn: false,
        reason: "COOLDOWN",
        nearestStore: { name: store.name, distanceMeters: 0 },
      });
    }
    expect(await prisma.pointsTransaction.count({ where: { userId } })).toBe(1);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: userId } })).points).toBe(20);
  });
});

describe("login and registration rate limits", () => {
  beforeEach(() => {
    process.env.LOGIN_MAX_FAILURES_PER_EMAIL = "3";
    process.env.LOGIN_MAX_FAILURES_PER_IP = "5";
    process.env.REGISTER_MAX_PER_IP = "2";
    app.set("trust proxy", 1);
  });
  afterEach(() => {
    delete process.env.LOGIN_MAX_FAILURES_PER_EMAIL;
    delete process.env.LOGIN_MAX_FAILURES_PER_IP;
    delete process.env.REGISTER_MAX_PER_IP;
    app.set("trust proxy", false);
  });

  const login = (path: string, email: string, password: string, ip = "203.0.113.1") =>
    api().post(path).set("X-Forwarded-For", ip).send({ email, password });

  it("locks an e-mail after repeated failures without affecting other e-mails", async () => {
    await registerUser("ana@test.com");
    await registerUser("beto@test.com");
    for (let i = 0; i < 3; i++) expect((await login("/auth/login", "ana@test.com", "mala")).status).toBe(401);

    const blocked = await login("/auth/login", "ana@test.com", "secret123");
    expect(blocked.status).toBe(429);
    expect(blocked.body.error).toMatch(/Demasiados intentos/);
    // Another e-mail from the same IP, and the same e-mail on another portal, still work.
    expect((await login("/auth/login", "beto@test.com", "secret123")).status).toBe(200);
    expect((await login("/admin/auth/login", "ana@test.com", "mala")).status).toBe(401);
  });

  it("locks an IP after repeated failures without affecting other IPs", async () => {
    await registerUser("ana@test.com");
    const results = await Promise.all(
      Array.from({ length: 8 }, (_, i) => login("/retailer/auth/login", `nadie${i}@test.com`, "mala"))
    );
    expect(results.filter((r) => r.status === 401)).toHaveLength(5);
    expect(results.filter((r) => r.status === 429)).toHaveLength(3);
    expect((await login("/retailer/auth/login", "otro@test.com", "mala")).status).toBe(429);
    expect((await login("/retailer/auth/login", "otro@test.com", "mala", "198.51.100.7")).status).toBe(401);
  });

  it("does not count successful logins and clears the e-mail counter on success", async () => {
    await registerUser("ana@test.com");
    // Four failures stay under the IP limit (5) but would exceed the e-mail limit (3) if not cleared.
    for (let round = 0; round < 2; round++) {
      expect((await login("/auth/login", "ana@test.com", "mala")).status).toBe(401);
      expect((await login("/auth/login", "ana@test.com", "mala")).status).toBe(401);
      expect((await login("/auth/login", "ana@test.com", "secret123")).status).toBe(200);
    }
  });

  it("limits registrations per IP", async () => {
    const register = (email: string, ip: string) =>
      api().post("/auth/register").set("X-Forwarded-For", ip).send({ name: "Ana", email, password: "secret123" });
    expect((await register("a@test.com", "203.0.113.9")).status).toBe(201);
    expect((await register("b@test.com", "203.0.113.9")).status).toBe(201);
    const blocked = await register("c@test.com", "203.0.113.9");
    expect(blocked.status).toBe(429);
    expect(blocked.body.error).toMatch(/Demasiados intentos/);
    expect((await register("c@test.com", "198.51.100.7")).status).toBe(201);
  });
});
