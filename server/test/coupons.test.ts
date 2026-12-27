import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { runTool } from "../src/assistant/tools";
import { prisma } from "../src/lib/prisma";
import { api, bearer, createRetailer, createStore, registerUser, resetDb, TEST_PLAZA_ID } from "./helpers";

beforeEach(resetDb);
afterAll(() => prisma.$disconnect());

async function giveCoupon(userId: string, expiresAt = new Date(Date.now() + 86400000)) {
  const coupon = await prisma.coupon.create({
    data: { plazaId: TEST_PLAZA_ID, title: "10% off", description: "Descuento", type: "DISCOUNT", value: "10%", expiresAt },
  });
  return prisma.userCoupon.create({ data: { plazaId: TEST_PLAZA_ID, userId, couponId: coupon.id } });
}

describe("códigos de cupón", () => {
  const show = async (token: string, id: string) => (await api().post(`/coupons/${id}/code`).set(bearer(token)).expect(200)).body as { code: string; expiresInSeconds: number };
  const read = (retailer: string, code: string, action = "redeem") => api().post(`/retailer/coupons/${action}`).set(bearer(retailer)).send({ code });

  async function setup() {
    const store = await createStore({ name: "Café Norte" });
    const retailer = await createRetailer(store.id);
    const member = await registerUser();
    return { store, retailer, ...member };
  }

  it("el locatario lo revisa y lo usa una sola vez, aunque llegue escrito con espacios o minúsculas", async () => {
    const { store, retailer, token, userId } = await setup();
    const uc = await giveCoupon(userId);
    const { code, expiresInSeconds } = await show(token, uc.id);
    expect(code).toMatch(/^[2-9A-HJKMNP-Z]{6}$/);
    expect(expiresInSeconds).toBeGreaterThan(590);
    // Dos pantallas abiertas muestran el mismo.
    expect((await show(token, uc.id)).code).toBe(code);
    const typed = ` ${code.slice(0, 3).toLowerCase()}-${code.slice(3)} `;
    const checked = await read(retailer, typed, "check");
    expect(checked.status).toBe(200);
    expect(checked.body.coupon).toMatchObject({ title: "10% off", value: "10%", store: null });
    expect(JSON.stringify(checked.body)).not.toContain("Ana");
    expect((await prisma.userCoupon.findUniqueOrThrow({ where: { id: uc.id } })).status).toBe("ACTIVE");

    expect((await read(retailer, typed)).status).toBe(200);
    const again = await read(retailer, code);
    expect(again.status).toBe(409);
    expect(again.body).toMatchObject({ code: "COUPON_USED", error: expect.stringContaining("en tu local") });
    const other = await createRetailer((await createStore()).id, "otro@test.com");
    expect((await read(other, code, "check")).body.error).toContain("en otro local");
    expect((await api().get(`/coupons/${uc.id}`).set(bearer(token))).body).toMatchObject({ status: "REDEEMED", store: "Café Norte" });
    expect(await prisma.couponCode.findFirstOrThrow()).toMatchObject({ storeId: store.id, usedAt: expect.any(Date) });
    expect((await api().post(`/coupons/${uc.id}/code`).set(bearer(token))).status).toBe(400);
  });

  it("cinco lecturas a la vez cuentan como un solo uso", async () => {
    const { retailer, token, userId } = await setup();
    const { code } = await show(token, (await giveCoupon(userId)).id);
    const results = await Promise.all(Array.from({ length: 5 }, () => read(retailer, code)));
    expect(results.map((r) => r.status).sort()).toEqual([200, 409, 409, 409, 409]);
  });

  it("dos pantallas que piden el código a la vez reciben el mismo", async () => {
    const { token, userId } = await setup();
    const { id } = await giveCoupon(userId);
    const codes = await Promise.all([1, 2, 3, 4].map(() => show(token, id)));
    expect(new Set(codes.map((c) => c.code)).size).toBe(1);
  });

  it("un código vencido no sirve y al pedir otro el anterior deja de existir", async () => {
    const { retailer, token, userId } = await setup();
    const { id } = await giveCoupon(userId);
    const { code } = await show(token, id);
    await prisma.couponCode.updateMany({ data: { expiresAt: new Date(Date.now() - 1000) } });
    expect((await read(retailer, code)).body.code).toBe("CODE_EXPIRED");
    const next = await show(token, id);
    expect(next.code).not.toBe(code);
    expect((await read(retailer, code)).body.code).toBe("CODE_NOT_FOUND");
    expect((await read(retailer, next.code)).status).toBe(200);
  });

  it("el código no dura más que el cupón", async () => {
    const { token, userId } = await setup();
    const { id } = await giveCoupon(userId, new Date(Date.now() + 90_000));
    const { code, expiresInSeconds } = await show(token, id);
    expect(expiresInSeconds).toBeLessThanOrEqual(90);
    expect((await show(token, id)).code).toBe(code);
  });

  it("solo lo usa el local del cupón, y el rechazo no lo gasta", async () => {
    const { store, retailer, token, userId } = await setup();
    const uc = await giveCoupon(userId);
    await prisma.coupon.update({ where: { id: uc.couponId }, data: { storeId: store.id } });
    const { code } = await show(token, uc.id);
    const other = await createRetailer((await createStore()).id, "otro@test.com");
    expect((await read(other, code)).body).toMatchObject({ code: "WRONG_STORE", error: "Este cupón solo se usa en Café Norte." });
    expect((await read(retailer, code)).status).toBe(200);
  });

  it("rechaza cupones vencidos, cancelados o ajenos, y códigos vacíos", async () => {
    const { retailer, token, userId } = await setup();
    const { token: otherToken } = await registerUser("luis@test.com");
    const expired = await giveCoupon(userId, new Date(Date.now() - 1000));
    expect((await api().post(`/coupons/${expired.id}/code`).set(bearer(token))).status).toBe(400);
    const uc = await giveCoupon(userId);
    expect((await api().post(`/coupons/${uc.id}/code`).set(bearer(otherToken))).status).toBe(404);
    const { code } = await show(token, uc.id);
    await prisma.coupon.update({ where: { id: uc.couponId }, data: { expiresAt: new Date(Date.now() - 1000) } });
    expect((await read(retailer, code)).body.code).toBe("COUPON_EXPIRED");
    await prisma.userCoupon.update({ where: { id: uc.id }, data: { status: "CANCELED" } });
    expect((await read(retailer, code)).body.code).toBe("CODE_NOT_FOUND");
    for (const bad of ["", " - ", "x".repeat(50)]) expect((await read(retailer, bad)).status).toBe(400);
  });

  it("el socio ya no puede marcarlo como usado", async () => {
    const { token, userId } = await setup();
    const uc = await giveCoupon(userId);
    const res = await api().post(`/coupons/${uc.id}/redeem`).set(bearer(token));
    expect(res.status).toBe(410);
    expect(res.body.code).toBe("APP_UPDATE_REQUIRED");
    expect((await prisma.userCoupon.findUniqueOrThrow({ where: { id: uc.id } })).status).toBe("ACTIVE");
  });
});

describe("retailer promotions", () => {
  it("counts only unexpired promotions as active and tells the plaza's calendar day", async () => {
    const store = await createStore();
    const token = await createRetailer(store.id);
    const retailer = await prisma.retailer.findFirstOrThrow({ where: { storeId: store.id } });
    const base = { plazaId: TEST_PLAZA_ID, storeId: store.id, retailerId: retailer.id, description: "Prueba", pointsCost: 10 };
    // End of May 20, 2099 in Mexico City is already May 21 in UTC.
    await prisma.promotion.create({ data: { ...base, title: "Vigente", expiresAt: new Date("2099-05-21T05:59:59Z") } });
    await prisma.promotion.create({ data: { ...base, title: "Vencida", expiresAt: new Date("2020-01-01T05:59:59Z") } });
    const res = await api().get("/retailer/analytics").set(bearer(token)).expect(200);
    expect(res.body.activePromotions).toBe(1);
    const { data } = await runTool({ role: "retailer", actorId: retailer.id, plazaId: TEST_PLAZA_ID }, "get_my_promotions", {});
    expect(data).toEqual(expect.arrayContaining([
      expect.objectContaining({ title: "Vigente", status: "activa", expiresAt: "2099-05-20" }),
      expect.objectContaining({ title: "Vencida", status: "terminada" }),
    ]));
  });

  it("lets a retailer create and pause only their own promotions", async () => {
    const { createRetailer } = await import("./helpers");
    const storeA = await createStore();
    const storeB = await createStore();
    const tokenA = await createRetailer(storeA.id, "a@test.com");
    const tokenB = await createRetailer(storeB.id, "b@test.com");

    const created = await api()
      .post("/retailer/promotions")
      .set(bearer(tokenA))
      .send({ title: "2x1", description: "Promo", pointsCost: 500, expiresAt: "2027-01-01" });
    expect(created.status).toBe(201);

    const list = await api().get("/retailer/promotions").set(bearer(tokenA));
    expect(list.body).toHaveLength(1);

    const othersPatch = await api().patch(`/retailer/promotions/${created.body.id}`).set(bearer(tokenB)).send({ active: false });
    expect(othersPatch.status).toBe(404);

    const ownPatch = await api().patch(`/retailer/promotions/${created.body.id}`).set(bearer(tokenA)).send({ active: false });
    expect(ownPatch.body.active).toBe(false);
  });
});
