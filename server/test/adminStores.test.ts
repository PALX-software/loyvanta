import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { prisma } from "../src/lib/prisma";
import { api, bearer, createAdmin, createPlaza, createRetailer, createStore, registerUser, resetDb, TEST_PLAZA_ID } from "./helpers";

beforeEach(resetDb);
afterAll(() => prisma.$disconnect());

async function memberCode(token: string) {
  return (await api().get("/wallet").set(bearer(token))).body.memberCode as string;
}

describe("PATCH /admin/stores/:id", () => {
  it("deactivating a store stops purchases and check-ins there; reactivating restores them", async () => {
    const adminToken = await createAdmin();
    const store = await createStore({ latitude: 19.44, longitude: -99.2 });
    const retailerToken = await createRetailer(store.id);
    const member = await registerUser();
    const code = await memberCode(member.token);
    const here = { latitude: 19.44, longitude: -99.2 };

    const off = await api().patch(`/admin/stores/${store.id}`).set(bearer(adminToken)).send({ active: false });
    expect(off.status).toBe(200);
    expect(off.body).toMatchObject({ id: store.id, active: false });

    const award = await api().post("/retailer/points/award").set(bearer(retailerToken)).send({ memberCode: code, amountSpent: 100 });
    expect(award.status).toBe(403);
    const checkin = await api().post("/points/checkin").set(bearer(member.token)).send(here);
    expect(checkin.body).toMatchObject({ checkedIn: false, reason: "NO_STORES_WITH_LOCATION" });
    expect(await prisma.pointsTransaction.count()).toBe(0);

    // The deactivated store's retailer has no session (open or new) until it is reactivated.
    const me = await api().get("/retailer/me").set(bearer(retailerToken));
    expect(me.status).toBe(403);
    expect(me.body).toEqual({ error: "Tu local está desactivado. Comunícate con la administración de tu plaza.", code: "STORE_INACTIVE" });
    const relogin = await api().post("/retailer/auth/login").send({ email: "shop@test.com", password: "secret123" });
    expect(relogin.status).toBe(403);
    expect(relogin.body.code).toBe("STORE_INACTIVE");
    expect(relogin.body.token).toBeUndefined();
    // A wrong password still gets the generic 401 (no hint that the account exists).
    expect((await api().post("/retailer/auth/login").send({ email: "shop@test.com", password: "mala-123" })).status).toBe(401);

    await api().patch(`/admin/stores/${store.id}`).set(bearer(adminToken)).send({ active: true }).expect(200);
    await api().post("/retailer/points/award").set(bearer(retailerToken)).send({ memberCode: code, amountSpent: 100 }).expect(200);
    expect((await api().post("/points/checkin").set(bearer(member.token)).send(here)).body).toMatchObject({ checkedIn: true });
  });

  it("an inactive store does not hide a nearby active one from check-in", async () => {
    const adminToken = await createAdmin();
    const closed = await createStore({ latitude: 19.44, longitude: -99.2 });
    const open = await prisma.store.create({ data: { plazaId: TEST_PLAZA_ID, name: "Abierta", category: "Moda", latitude: 19.4402, longitude: -99.2 } });
    await api().patch(`/admin/stores/${closed.id}`).set(bearer(adminToken)).send({ active: false }).expect(200);
    const { token } = await registerUser();

    const res = await api().post("/points/checkin").set(bearer(token)).send({ latitude: 19.44, longitude: -99.2 });
    expect(res.body).toMatchObject({ checkedIn: true, store: { id: open.id } });
  });

  it("enforces pointsPerUnit bounds (0 < rate <= 10)", async () => {
    const adminToken = await createAdmin();
    const store = await createStore();
    const patch = (body: unknown) => api().patch(`/admin/stores/${store.id}`).set(bearer(adminToken)).send(body as object);

    for (const pointsPerUnit of [0, -1, 10.01, 1000, "2"]) {
      expect((await patch({ pointsPerUnit })).status).toBe(400);
    }
    expect((await patch({ active: "no" })).status).toBe(400);
    expect((await prisma.store.findUniqueOrThrow({ where: { id: store.id } })).pointsPerUnit).toBe(1);

    expect((await patch({ pointsPerUnit: 10 })).body.pointsPerUnit).toBe(10);
    expect((await patch({ pointsPerUnit: 0.5 })).body.pointsPerUnit).toBe(0.5);
  });

  it("ignores fields outside active and pointsPerUnit", async () => {
    const adminToken = await createAdmin();
    const store = await createStore();
    const res = await api().patch(`/admin/stores/${store.id}`).set(bearer(adminToken))
      .send({ name: "Otra", taxId: "XAXX010101000", checkInRadiusM: 100000 });
    expect(res.status).toBe(200);
    const saved = await prisma.store.findUniqueOrThrow({ where: { id: store.id } });
    expect(saved).toMatchObject({ name: "Tienda Test", taxId: null, checkInRadiusM: 60 });
  });

  it("answers 404 for an unknown store without ending the admin session", async () => {
    const adminToken = await createAdmin();
    const res = await api().patch("/admin/stores/does-not-exist").set(bearer(adminToken)).send({ active: false });
    expect(res.status).toBe(404);
    expect((await api().get("/admin/stores").set(bearer(adminToken))).status).toBe(200);
  });
});

describe("POST /admin/stores", () => {
  const body = {
    name: "Moda Norte",
    legalName: "Moda Norte SA de CV",
    taxId: "MNO010101AB1",
    category: "Moda",
    retailer: { name: "Encargada", email: "norte@test.com" },
  };

  it("creates the store with a retailer account that signs in with the retailer role only", async () => {
    const adminToken = await createAdmin();
    const res = await api().post("/admin/stores").set(bearer(adminToken)).send(body);
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ name: "Moda Norte", taxId: "MNO010101AB1", active: true, pointsPerUnit: 1 });
    expect(res.body.retailer).toEqual({ id: expect.any(String), name: "Encargada", email: "norte@test.com" });
    expect(JSON.stringify(res.body)).not.toContain("passwordHash");
    // The password is generated by the server, shown once, and must be changed on first sign-in.
    const temp = res.body.temporaryPassword as string;
    expect(temp).toHaveLength(20);
    expect(res.headers["cache-control"]).toBe("no-store");

    const saved = await prisma.retailer.findUniqueOrThrow({ where: { email: "norte@test.com" } });
    expect(saved.mustChangePassword).toBe(true);
    expect(JSON.stringify(saved)).not.toContain(temp);
    expect((await api().get("/admin/stores").set(bearer(adminToken))).text).not.toContain(temp);

    const first = await api().post("/retailer/auth/login").send({ email: "norte@test.com", password: temp });
    expect(first.status).toBe(200);
    expect(first.body.retailer).toMatchObject({ mustChangePassword: true, store: { id: res.body.id } });
    expect((await api().get("/retailer/me").set(bearer(first.body.token))).body.code).toBe("PASSWORD_CHANGE_REQUIRED");
    const short = await api().post("/retailer/auth/password").set(bearer(first.body.token)).send({ currentPassword: temp, newPassword: "1234567" });
    expect(short.status).toBe(400);
    const changed = await api().post("/retailer/auth/password").set(bearer(first.body.token)).send({ currentPassword: temp, newPassword: "secret123" });
    expect(changed.status).toBe(200);
    const login = await api().post("/retailer/auth/login").send({ email: "norte@test.com", password: "secret123" });
    expect(login.status).toBe(200);
    await api().get("/retailer/me").set(bearer(login.body.token)).expect(200);
    // The new account is not a member or an admin.
    expect((await api().get("/wallet").set(bearer(login.body.token))).status).toBe(403);
    expect((await api().get("/admin/stores").set(bearer(login.body.token))).status).toBe(403);
    expect((await api().post("/admin/auth/login").send({ email: "norte@test.com", password: "secret123" })).status).toBe(401);
  });

  it("ignores a password sent by the client: only the generated one works", async () => {
    const adminToken = await createAdmin();
    const res = await api().post("/admin/stores").set(bearer(adminToken)).send({ ...body, retailer: { ...body.retailer, password: "elegida-123" } });
    expect(res.status).toBe(201);
    expect((await api().post("/retailer/auth/login").send({ email: "norte@test.com", password: "elegida-123" })).status).toBe(401);
    expect((await api().post("/retailer/auth/login").send({ email: "norte@test.com", password: res.body.temporaryPassword })).status).toBe(200);
  });

  it("a store without a retailer account returns no password", async () => {
    const adminToken = await createAdmin();
    const res = await api().post("/admin/stores").set(bearer(adminToken)).send({ ...body, retailer: undefined });
    expect(res.status).toBe(201);
    expect(res.body.temporaryPassword).toBeUndefined();
  });

  it("refuses a retailer e-mail already in use and leaves no orphan store", async () => {
    const adminToken = await createAdmin();
    await api().post("/admin/stores").set(bearer(adminToken)).send(body).expect(201);
    const dup = await api().post("/admin/stores").set(bearer(adminToken)).send({ ...body, name: "Otra", taxId: "OTR010101AB1" });
    expect(dup.status).toBe(409);
    expect(await prisma.store.count()).toBe(1);
  });

  // Documents current behaviour: the tax ID is not unique in the schema (see report).
  it("currently accepts two stores with the same tax ID", async () => {
    const adminToken = await createAdmin();
    await api().post("/admin/stores").set(bearer(adminToken)).send(body).expect(201);
    const second = await api().post("/admin/stores").set(bearer(adminToken))
      .send({ ...body, name: "Moda Norte 2", retailer: { ...body.retailer, email: "norte2@test.com" } });
    expect(second.status).toBe(201);
  });

  it("validates the payload", async () => {
    const adminToken = await createAdmin();
    for (const bad of [
      { ...body, name: "A" },
      { ...body, category: undefined },
      { ...body, pointsPerUnit: 11 },
      { ...body, retailer: { ...body.retailer, email: "no-es-correo" } },
    ]) {
      expect((await api().post("/admin/stores").set(bearer(adminToken)).send(bad)).status).toBe(400);
    }
    expect(await prisma.store.count()).toBe(0);
    expect(await prisma.retailer.count()).toBe(0);
  });
});

describe("GET/PATCH /admin/plaza", () => {
  it("each admin reads and edits only the profile of their own plaza", async () => {
    const other = await createPlaza("plaza-b");
    const a = await createAdmin("a@test.com");
    const a2 = await createAdmin("a2@test.com");
    const b = await createAdmin("b@test.com", other.id);

    expect((await api().get("/admin/plaza").set(bearer(a))).body).toMatchObject({ id: TEST_PLAZA_ID, slug: "plaza-test", status: "ACTIVE" });
    const saved = await api().patch("/admin/plaza").set(bearer(a)).send({ name: "Plaza A", taxId: "PLA010101AB1", levels: 3 });
    expect(saved.status).toBe(200);
    expect(saved.body).toMatchObject({ name: "Plaza A", levels: 3 });

    // A second admin of the same plaza sees the same profile; the other plaza's admin does not.
    expect((await api().get("/admin/plaza").set(bearer(a2))).body).toMatchObject({ name: "Plaza A", taxId: "PLA010101AB1" });
    expect((await api().get("/admin/plaza").set(bearer(b))).body).toMatchObject({ id: other.id, taxId: null });
    await api().patch("/admin/plaza").set(bearer(b)).send({ name: "Plaza B" }).expect(200);
    expect((await prisma.plaza.findUniqueOrThrow({ where: { id: TEST_PLAZA_ID } })).name).toBe("Plaza A");
    expect(await prisma.plaza.count()).toBe(2);
  });

  it("cannot change the plaza's id, slug or status and validates fields", async () => {
    const a = await createAdmin("a@test.com");
    for (const bad of [{ id: "other" }, { slug: "otra" }, { status: "SUSPENDED" }, { levels: 2.5 }, { managerEmail: "x" }, { profileStatus: "PUBLISHED" }, { name: 5 }]) {
      expect((await api().patch("/admin/plaza").set(bearer(a)).send(bad)).status).toBe(400);
    }
    const plaza = await prisma.plaza.findUniqueOrThrow({ where: { id: TEST_PLAZA_ID } });
    expect(plaza).toMatchObject({ slug: "plaza-test", status: "ACTIVE" });
    await api().patch("/admin/plaza").set(bearer(a)).send({ profileStatus: "COMPLETE" }).expect(200);
  });
});

describe("GET /stores (public directory)", () => {
  it("lists only active stores with their public fields", async () => {
    const adminToken = await createAdmin();
    const res1 = await api().post("/admin/stores").set(bearer(adminToken)).send({
      name: "Visible", legalName: "Visible SA de CV", taxId: "VIS010101AB1", category: "Moda",
    });
    const hidden = await createStore();
    await api().patch(`/admin/stores/${hidden.id}`).set(bearer(adminToken)).send({ active: false }).expect(200);

    // Another plaza's store never shows up.
    const other = await createPlaza("plaza-b");
    await createStore({ plazaId: other.id, name: "Ajena" });

    expect((await api().get("/stores")).status).toBe(400);
    expect((await api().get("/stores?plaza=no-existe")).status).toBe(400);
    const res = await api().get("/stores?plaza=plaza-test");
    expect(res.status).toBe(200);
    expect(res.body.map((s: { id: string }) => s.id)).toEqual([res1.body.id]);
    expect(Object.keys(res.body[0]).sort()).toEqual([
      "category", "coverUrl", "distanceMeters", "id", "latitude", "location", "logoUrl", "longitude", "name",
      "perks", "pointsPerUnit", "tagline",
    ]);
    const raw = JSON.stringify(res.body);
    expect(raw).not.toContain("VIS010101AB1");
    expect(raw).not.toContain("Visible SA de CV");

    expect((await api().get("/stores/categories?plaza=plaza-test")).body).toEqual(["Todos", "Moda"]);
    // With a member token, the token's plaza decides (a ?plaza of another plaza is ignored).
    const { token } = await registerUser();
    const mine = await api().get("/stores?plaza=plaza-b").set(bearer(token));
    expect(mine.body.map((s: { id: string }) => s.id)).toEqual([res1.body.id]);
  });

  it("shows the brand the retailer saved, with its services as a list", async () => {
    const store = await createStore();
    const retailer = await createRetailer(store.id);
    const save = (body: object) => api().patch("/retailer/store").set(bearer(retailer)).send(body);
    const listed = async () => (await api().get("/stores?plaza=plaza-test").expect(200)).body[0];

    expect(await listed()).toMatchObject({ tagline: null, perks: [] });
    await save({ tagline: "  Siempre cerca  ", perks: " Envío a domicilio, , Pago con tarjeta," }).expect(200);
    expect(await listed()).toMatchObject({ tagline: "Siempre cerca", perks: ["Envío a domicilio", "Pago con tarjeta"] });

    expect((await save({ tagline: "a".repeat(121) }).expect(400)).body.details.fieldErrors.tagline[0]).toMatch(/120/);
    expect((await save({ perks: "a".repeat(301) }).expect(400)).body.details.fieldErrors.perks[0]).toMatch(/300/);
    await save({ perks: Array(11).fill("a").join(",") }).expect(400);
    for (const tagline of ["dos\nlíneas", "nulo\u0000", "\u202eoculto"]) await save({ tagline }).expect(400);
    expect((await listed()).tagline).toBe("Siempre cerca");
    await save({ tagline: "", perks: "" }).expect(200);
    expect(await listed()).toMatchObject({ tagline: "", perks: [] });

    // A longer text saved before the limits does not block other changes, but cannot be edited into another long one.
    const old = "a".repeat(200);
    await prisma.store.update({ where: { id: store.id }, data: { tagline: old } });
    await save({ tagline: old, perks: "Citas" }).expect(200);
    expect(await listed()).toMatchObject({ tagline: old, perks: ["Citas"] });
    await save({ tagline: `${old}b` }).expect(400);
  });

  it("filters by category and sorts by distance", async () => {
    await prisma.store.create({ data: { plazaId: TEST_PLAZA_ID, name: "Lejos", category: "Moda", latitude: 19.5, longitude: -99.2 } });
    await prisma.store.create({ data: { plazaId: TEST_PLAZA_ID, name: "Cerca", category: "Moda", latitude: 19.44, longitude: -99.2 } });
    await prisma.store.create({ data: { plazaId: TEST_PLAZA_ID, name: "Comida", category: "Comida", latitude: 19.44, longitude: -99.2 } });

    const res = await api().get("/stores?plaza=plaza-test&category=Moda&lat=19.44&lng=-99.2");
    expect(res.body.map((s: { name: string }) => s.name)).toEqual(["Cerca", "Lejos"]);
    expect(res.body[0].distanceMeters).toBe(0);
    expect((await api().get("/stores?plaza=plaza-test&category=Todos")).body).toHaveLength(3);
  });
});
