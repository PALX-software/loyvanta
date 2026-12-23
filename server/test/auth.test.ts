import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { prisma } from "../src/lib/prisma";
import { api, bearer, createAdmin, createRetailer, createStore, registerUser, resetDb, TEST_PLAZA_SLUG } from "./helpers";

beforeEach(resetDb);
afterAll(() => prisma.$disconnect());

describe("auth", () => {
  it("health check responds", async () => {
    const res = await api().get("/health");
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ok: true, imageUploads: true });
  });

  it("registers a new member and logs in", async () => {
    const reg = await api().post("/auth/register").send({ plazaSlug: TEST_PLAZA_SLUG, name: "Ana", email: "ana@test.com", password: "secret123" });
    expect(reg.status).toBe(201);
    expect(reg.body.token).toBeTruthy();

    const login = await api().post("/auth/login").send({ plazaSlug: TEST_PLAZA_SLUG, email: "ana@test.com", password: "secret123" });
    expect(login.status).toBe(200);
    expect(login.body.token).toBeTruthy();
  });

  it("rejects duplicate email, bad input and wrong password", async () => {
    await registerUser("ana@test.com");
    const dup = await api().post("/auth/register").send({ plazaSlug: TEST_PLAZA_SLUG, name: "Ana", email: "ana@test.com", password: "secret123" });
    expect(dup.status).toBe(409);

    const bad = await api().post("/auth/register").send({ plazaSlug: TEST_PLAZA_SLUG, name: "A", email: "not-an-email", password: "1" });
    expect(bad.status).toBe(400);

    const wrong = await api().post("/auth/login").send({ plazaSlug: TEST_PLAZA_SLUG, email: "ana@test.com", password: "nope" });
    expect(wrong.status).toBe(401);
  });

  it("requires a token for member routes", async () => {
    expect((await api().get("/wallet")).status).toBe(401);
    expect((await api().get("/wallet").set(bearer("garbage"))).status).toBe(401);
  });

  it("keeps roles separate: members cannot use admin or retailer routes", async () => {
    const { token: memberToken } = await registerUser();
    const store = await createStore();
    const retailerToken = await createRetailer(store.id);
    const adminToken = await createAdmin();

    expect((await api().get("/admin/metrics").set(bearer(memberToken))).status).toBe(403);
    expect((await api().get("/admin/metrics").set(bearer(retailerToken))).status).toBe(403);
    expect((await api().get("/admin/metrics").set(bearer(adminToken))).status).toBe(200);

    expect((await api().get("/retailer/promotions").set(bearer(memberToken))).status).toBe(403);
    expect((await api().get("/retailer/promotions").set(bearer(retailerToken))).status).toBe(200);
  });
});
