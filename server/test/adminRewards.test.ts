import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { prisma } from "../src/lib/prisma";
import { api, bearer, createAdmin, createPlaza, createRetailer, createStore, redeemCoupon, registerUser, resetDb } from "./helpers";

beforeEach(resetDb);
afterAll(() => prisma.$disconnect());

const inDays = (days: number) => new Date(Date.now() + days * 86400000).toISOString();
const reward = (overrides: Record<string, unknown> = {}) => ({
  title: "Café de cortesía", description: "En cualquier bebida caliente", type: "PERK", value: "1 café", pointsCost: 100, expiresAt: inDays(5), ...overrides,
});
const create = (token: string, overrides = {}) => api().post("/admin/rewards").set(bearer(token)).send(reward(overrides));
const list = async (token: string) => (await api().get("/admin/rewards").set(bearer(token)).expect(200)).body;
const catalog = async (token: string) => (await api().get("/wallet/rewards").set(bearer(token)).expect(200)).body;
const claim = (token: string, id: string) => api().post(`/wallet/rewards/${id}/claim`).set(bearer(token)).send({ pointsCost: 100 });

async function member(points: number, email?: string) {
  const account = await registerUser(email);
  await prisma.user.update({ where: { id: account.userId }, data: { points } });
  return account.token;
}

describe("recompensas del catálogo", () => {
  it("la plaza crea una recompensa y el socio la canjea", async () => {
    const admin = await createAdmin();
    const store = await createStore();
    const general = (await create(admin).expect(201)).body;
    const ofStore = (await create(admin, { title: "Postre", storeId: store.id, pointsCost: 200 }).expect(201)).body;
    expect(general).toMatchObject({ store: null, claimed: 0, pointsCost: 100 });
    expect(ofStore.store).toMatchObject({ id: store.id });

    const token = await member(100);
    expect(await catalog(token)).toMatchObject([{ id: general.id, unlocked: true, value: "1 café" }, { id: ofStore.id, pointsToUnlock: 100 }]);
    await claim(token, general.id).expect(201);
    expect((await list(admin)).find((r: { id: string }) => r.id === general.id)).toMatchObject({ claimed: 1 });
  });

  it("retirarla la saca del catálogo y respeta los cupones ya entregados", async () => {
    const admin = await createAdmin();
    const { id } = (await create(admin).expect(201)).body;
    const first = await member(100, "a@test.com");
    const second = await member(100, "b@test.com");
    const issued = (await claim(first, id).expect(201)).body;

    await api().post(`/admin/rewards/${id}/withdraw`).set(bearer(admin)).expect(200);
    expect(await catalog(second)).toEqual([]);
    await claim(second, id).expect(404);
    expect(await list(admin)).toMatchObject([{ id, pointsCost: null, claimed: 1 }]);
    expect((await redeemCoupon(first, issued.id, await createRetailer((await createStore()).id))).status).toBe(200);
    await api().post(`/admin/rewards/${id}/withdraw`).set(bearer(admin)).expect(404);
  });

  it("un reintento no duplica la recompensa y se puede repetir después de retirarla", async () => {
    const admin = await createAdmin();
    const same = { expiresAt: inDays(5) };
    const statuses = (await Promise.all([create(admin, same), create(admin, same)])).map((r) => r.status).sort();
    expect(statuses).toEqual([201, 409]);
    const [published] = await list(admin);
    await api().post(`/admin/rewards/${published.id}/withdraw`).set(bearer(admin)).expect(200);
    await create(admin, same).expect(201);
  });

  it("no publica más recompensas de las que ve el socio", async () => {
    const admin = await createAdmin();
    const { id, ...first } = (await create(admin).expect(201)).body;
    const { plazaId } = await prisma.coupon.findUniqueOrThrow({ where: { id } });
    const { title, description, type, value, expiresAt } = first;
    await prisma.coupon.createMany({
      data: Array.from({ length: 49 }, (_, i) => ({ title: `${title} ${i}`, description, type, value, expiresAt, pointsCost: 200, plazaId })),
    });
    expect((await create(admin, { title: "Otra" }).expect(409)).body.error).toMatch(/50 recompensas/);
    await api().post(`/admin/rewards/${id}/withdraw`).set(bearer(admin)).expect(200);
    await create(admin, { title: "Otra" }).expect(201);
    expect(await catalog(await member(0))).toHaveLength(50);
  });

  it("rechaza datos inválidos y campos ajenos", async () => {
    const admin = await createAdmin();
    for (const bad of [
      { title: " " }, { description: "" }, { type: "OTRO" }, { value: "" }, { pointsCost: 0 }, { pointsCost: 1.5 },
      { pointsCost: 1_000_001 }, { expiresAt: inDays(-3) }, { expiresAt: "ayer" }, { expiresAt: "+020000-01-01T00:00:00Z" }, { plazaId: "otra" }, { id: "promo_x" },
    ]) await create(admin, bad).expect(400);
    expect(await prisma.coupon.count()).toBe(0);
  });

  it("no usa locales inactivos ni nada de otra plaza", async () => {
    const admin = await createAdmin();
    const other = await createPlaza("otra");
    const otherAdmin = await createAdmin("otra@test.com", other.id);
    const foreign = await createStore({ plazaId: other.id });
    const inactive = await createStore();
    await prisma.store.update({ where: { id: inactive.id }, data: { active: false } });
    await create(admin, { storeId: foreign.id }).expect(404);
    await create(admin, { storeId: inactive.id }).expect(404);

    const { id } = (await create(admin).expect(201)).body;
    expect(await list(otherAdmin)).toEqual([]);
    await api().post(`/admin/rewards/${id}/withdraw`).set(bearer(otherAdmin)).expect(404);
    expect((await prisma.coupon.findUniqueOrThrow({ where: { id } })).pointsCost).toBe(100);
  });

  it("no muestra ni retira los cupones de promociones de locatarios", async () => {
    const admin = await createAdmin();
    const { id } = (await create(admin).expect(201)).body;
    await prisma.coupon.update({ where: { id }, data: { id: "promo_x" } });
    expect(await list(admin)).toEqual([]);
    await api().post("/admin/rewards/promo_x/withdraw").set(bearer(admin)).expect(404);
  });
});

describe("ubicación del local", () => {
  const here = { latitude: 19.0414, longitude: -98.2063 };

  it("se captura en el alta y permite el check-in", async () => {
    const admin = await createAdmin();
    await api().post("/admin/stores").set(bearer(admin)).send({ name: "Local nuevo", category: "Hogar", ...here }).expect(201);
    const { token } = await registerUser();
    const res = await api().post("/points/checkin").set(bearer(token)).send(here).expect(200);
    expect(res.body).toMatchObject({ checkedIn: true });
  });

  it("se agrega y se quita después; siempre las dos coordenadas", async () => {
    const admin = await createAdmin();
    const { id } = (await api().post("/admin/stores").set(bearer(admin)).send({ name: "Sin mapa", category: "Hogar" }).expect(201)).body;
    const patch = (body: object) => api().patch(`/admin/stores/${id}`).set(bearer(admin)).send(body);
    for (const bad of [{ latitude: 19 }, { longitude: -98 }, { latitude: 19, longitude: null }, { latitude: 91, longitude: 0 }, { latitude: 0, longitude: 181 }]) {
      await patch(bad).expect(400);
    }
    expect((await patch(here).expect(200)).body).toMatchObject(here);
    // Otro cambio no toca la ubicación.
    expect((await patch({ active: false }).expect(200)).body).toMatchObject(here);
    expect((await patch({ latitude: null, longitude: null }).expect(200)).body).toMatchObject({ latitude: null, longitude: null });
  });
});
