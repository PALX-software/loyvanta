import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import app from "../src/app";
import { prisma } from "../src/lib/prisma";
import { api, bearer, createAdmin, createRetailer, createStore, registerUser, resetDb, TEST_PLAZA_SLUG } from "./helpers";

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
    api().post(path).set("X-Forwarded-For", ip).send({ plazaSlug: TEST_PLAZA_SLUG, email, password });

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

  it("failures from one address do not lock the owner out elsewhere, but a distributed guess does", async () => {
    await registerUser("ana@test.com");
    for (let i = 0; i < 4; i++) await login("/auth/login", "ana@test.com", "mala");
    expect((await login("/auth/login", "ana@test.com", "secret123")).status).toBe(429);
    expect((await login("/auth/login", "ana@test.com", "secret123", "198.51.100.1")).status).toBe(200);
    // 15 failures (3 x 5) from any address.
    for (let i = 0; i < 15; i++) expect((await login("/auth/login", "ana@test.com", "mala", `198.51.100.${10 + i}`)).status).toBe(401);
    expect((await login("/auth/login", "ana@test.com", "secret123", "198.51.100.99")).status).toBe(429);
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
      api().post("/auth/register").set("X-Forwarded-For", ip).send({ plazaSlug: TEST_PLAZA_SLUG, name: "Ana", email, password: "secret123" });
    expect((await register("a@test.com", "203.0.113.9")).status).toBe(201);
    expect((await register("b@test.com", "203.0.113.9")).status).toBe(201);
    const blocked = await register("c@test.com", "203.0.113.9");
    expect(blocked.status).toBe(429);
    expect(blocked.body.error).toMatch(/Demasiados intentos/);
    expect((await register("c@test.com", "198.51.100.7")).status).toBe(201);
  });
});

describe("purchase retries without a receipt number (Idempotency-Key)", () => {
  async function setup() {
    const store = await createStore({ pointsPerUnit: 1 });
    const retailerToken = await createRetailer(store.id);
    const member = await memberWithCode();
    const award = (key: string | null, body: Record<string, unknown> = {}, token = retailerToken) => {
      const req = api().post("/retailer/points/award").set(bearer(token));
      if (key !== null) req.set("Idempotency-Key", key);
      return req.send({ memberCode: member.memberCode, amountSpent: 150, ...body });
    };
    return { store, retailerToken, member, award };
  }

  it("credits concurrent and repeated submissions with the same key only once and replays the result", async () => {
    const { member, award } = await setup();
    const key = "4b0c1f0e-5a7e-4a43-9f43-0c2d7f9a1b11";

    const results = await Promise.all(Array.from({ length: 5 }, () => award(key)));
    expect(results.map((r) => r.status)).toEqual(Array(5).fill(200));
    for (const r of results) expect(r.body).toMatchObject({ pointsEarned: 150, totalPoints: 150 });
    const retry = await award(key);
    expect(retry.status).toBe(200);
    expect(retry.body).toMatchObject({ pointsEarned: 150, totalPoints: 150, replayed: true });

    expect(await prisma.pointsTransaction.count({ where: { userId: member.userId } })).toBe(1);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: member.userId } })).points).toBe(150);
  });

  it("replays a landed purchase after the store is reactivated or the balance changed since", async () => {
    const { store, member, award } = await setup();
    const key = "replay-after-change-1";
    expect((await award(key)).status).toBe(200);

    // While the store is deactivated its retailer has no session at all (STORE_INACTIVE); the
    // retry neither repeats nor loses the purchase, and replays it once reactivated.
    await prisma.store.update({ where: { id: store.id }, data: { active: false } });
    const afterDeactivation = await award(key);
    expect(afterDeactivation.status).toBe(403);
    expect(afterDeactivation.body.code).toBe("STORE_INACTIVE");

    await prisma.store.update({ where: { id: store.id }, data: { active: true } });
    const afterReactivation = await award(key);
    expect(afterReactivation.status).toBe(200);
    expect(afterReactivation.body).toMatchObject({ pointsEarned: 150, replayed: true });
    await prisma.user.update({ where: { id: member.userId }, data: { points: 2_147_483_600 } });
    const nearLimit = await award(key);
    expect(nearLimit.status).toBe(200);
    expect(nearLimit.body).toMatchObject({ pointsEarned: 150, replayed: true });

    expect(await prisma.pointsTransaction.count({ where: { userId: member.userId } })).toBe(1);
    // A new key on the inactive store is still refused.
    await prisma.store.update({ where: { id: store.id }, data: { active: false } });
    const inactive = await award("replay-after-change-2");
    expect(inactive.status).toBe(403);
    expect(inactive.body).toEqual({ error: "Tu local está desactivado. Comunícate con la administración de tu plaza.", code: "STORE_INACTIVE" });
    // Reusing the landed key for another existing member or an unknown code on the
    // inactive store gives the same 403 (no member-code oracle).
    const other = await memberWithCode("otro@test.com");
    expect((await award(key, { memberCode: other.memberCode })).status).toBe(403);
    expect((await award(key, { memberCode: "LV-NOEXISTE" })).status).toBe(403);
  });

  it("rejects reusing a key for a different purchase", async () => {
    const { member, award } = await setup();
    expect((await award("clave-unica-123")).status).toBe(200);
    const other = await award("clave-unica-123", { amountSpent: 999 });
    expect(other.status).toBe(409);
    expect(other.body.error).toMatch(/clave/i);
    expect(other.body.code).toBe("IDEMPOTENCY_MISMATCH");
    expect((await prisma.user.findUniqueOrThrow({ where: { id: member.userId } })).points).toBe(150);
  });

  it("scopes keys to the store and keeps purchases without a key working", async () => {
    const { member, award } = await setup();
    const otherStore = await createStore();
    const otherToken = await createRetailer(otherStore.id, "otra@test.com");
    expect((await award("clave-compartida")).status).toBe(200);
    expect((await award("clave-compartida", {}, otherToken)).status).toBe(200);
    expect((await award(null)).status).toBe(200);
    expect((await award(null)).status).toBe(200);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: member.userId } })).points).toBe(600);
  });

  it("validates the key format", async () => {
    const { member, award } = await setup();
    for (const key of ["corta", "x".repeat(129), "con espacio 123", "acentuación1"]) {
      expect((await award(key)).status).toBe(400);
    }
    expect(await prisma.pointsTransaction.count({ where: { userId: member.userId } })).toBe(0);
  });
});

describe("inputs that used to cause server errors", () => {
  it("only members can check in", async () => {
    const store = await createStore();
    const retailerToken = await createRetailer(store.id);
    const adminToken = await createAdmin();
    for (const token of [retailerToken, adminToken]) {
      const checkin = await api().post("/points/checkin").set(bearer(token)).send({ latitude: 19.44, longitude: -99.2 });
      expect(checkin.status).toBe(403);
    }
    expect(await prisma.pointsTransaction.count()).toBe(0);
  });

  it("the demo self-scan endpoint no longer exists", async () => {
    const { token, userId } = await registerUser();
    const res = await api().post("/points/scan").set(bearer(token)).send({ amount: 5200 });
    expect(res.status).toBe(404);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: userId } })).points).toBe(0);
    expect(await prisma.pointsTransaction.count()).toBe(0);
  });

  it("rejects non-finite or out-of-range numbers", async () => {
    const { token } = await registerUser();
    await createStore();
    const raw = (path: string, body: string) =>
      api().post(path).set(bearer(token)).set("Content-Type", "application/json").send(body);
    expect((await raw("/points/checkin", '{"latitude": 1e400, "longitude": -99.2}')).status).toBe(400);
    expect((await raw("/points/checkin", '{"latitude": 19.44, "longitude": 500}')).status).toBe(400);

    const adminToken = await createAdmin();
    const store = await createStore();
    const patch = await api().patch(`/admin/stores/${store.id}`).set(bearer(adminToken))
      .set("Content-Type", "application/json").send('{"pointsPerUnit": 1e400}');
    expect(patch.status).toBe(400);
  });

  it("answers 409 instead of 500 when a check-in would exceed the balance limit", async () => {
    const { token, userId } = await registerUser();
    await createStore({ latitude: 19.44, longitude: -99.2 });
    await prisma.user.update({ where: { id: userId }, data: { points: 2_147_483_640 } });
    const res = await api().post("/points/checkin").set(bearer(token)).send({ latitude: 19.44, longitude: -99.2 });
    expect(res.status).toBe(409);
    expect(res.body.error).toBe("El saldo excedería el límite permitido");
    expect(await prisma.pointsTransaction.count({ where: { userId } })).toBe(0);
  });

  it("validates promotion expiry dates and points cost", async () => {
    const store = await createStore();
    const retailerToken = await createRetailer(store.id);
    const create = (body: Record<string, unknown>) =>
      api().post("/retailer/promotions").set(bearer(retailerToken))
        .send({ title: "Promo", description: "Descripción", pointsCost: 100, expiresAt: "2999-01-01T00:00:00.000Z", ...body });

    for (const expiresAt of ["no-es-fecha", "2020-01-01T00:00:00.000Z", ""]) {
      expect((await create({ expiresAt })).status).toBe(400);
    }
    for (const pointsCost of [1_000_001, 1e20, 1.5, 0]) {
      expect((await create({ pointsCost })).status).toBe(400);
    }
    expect(await prisma.promotion.count()).toBe(0);

    // The web sends the end of the chosen day: today is accepted, but not a time that already passed.
    const today = new Date().toISOString().slice(0, 10);
    expect((await create({ expiresAt: `${today}T00:00:00.000Z` })).status).toBe(400);
    expect((await create({ expiresAt: `${today}T23:59:59.999Z` })).status).toBe(201);
    expect((await create({ pointsCost: 1_000_000 })).status).toBe(201);
  });

  it("does not leave an orphan store when the retailer e-mail is taken", async () => {
    const adminToken = await createAdmin();
    const existing = await createStore();
    await createRetailer(existing.id, "tomado@test.com");

    const res = await api().post("/admin/stores").set(bearer(adminToken)).send({
      name: "Nueva tienda", category: "Moda",
      retailer: { name: "Dueño", email: "tomado@test.com", password: "secret123" },
    });
    expect(res.status).toBe(409);
    expect(res.body.error).toMatch(/correo/);
    expect(await prisma.store.count({ where: { name: "Nueva tienda" } })).toBe(0);

    const ok = await api().post("/admin/stores").set(bearer(adminToken)).send({
      name: "Nueva tienda", category: "Moda",
      retailer: { name: "Dueño", email: "libre@test.com", password: "secret123" },
    });
    expect(ok.status).toBe(201);
    expect(ok.body.retailer).toMatchObject({ email: "libre@test.com" });
  });
});
