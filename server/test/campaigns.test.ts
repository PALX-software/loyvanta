import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { prisma } from "../src/lib/prisma";
import { api, bearer, createAdmin, createPlaza, createRetailer, createStore, redeemCoupon, registerUser, resetDb, TEST_PLAZA_ID } from "./helpers";

beforeEach(resetDb);
afterAll(() => prisma.$disconnect());

const DAY = 86_400_000;
const inDays = (days: number) => new Date(Date.now() + days * DAY).toISOString();
const offer = (over: object = {}) => ({
  title: "Latte frío", description: "Vaso mediano", type: "PERK", value: "1 latte", pointsCost: 100, expiresAt: inDays(20), ...over,
});

async function member(points = 500, email = "ana@test.com") {
  const account = await registerUser(email);
  const tier = points >= 15000 ? "PLATINUM" : points >= 5000 ? "GOLD" : "SILVER";
  await prisma.user.update({ where: { id: account.userId }, data: { points, tier } });
  return account;
}

async function shop(name = "Café", email = "shop@test.com") {
  const store = await createStore({ name });
  return { store, token: await createRetailer(store.id, email) };
}

const publish = async (token: string, over: object = {}) =>
  (await api().post("/retailer/promotions").set(bearer(token)).send(offer(over)).expect(201)).body as { id: string; status: string };
const catalog = async (token: string) => (await api().get("/wallet/rewards").set(bearer(token)).expect(200)).body;
const claim = (token: string, id: string, pointsCost = 100) => api().post(`/wallet/rewards/promo_${id}/claim`).set(bearer(token)).send({ pointsCost });

describe("campañas del locatario", () => {
  it("no se ofrece antes de empezar, como borrador ni después de terminarla", async () => {
    const { token } = await shop();
    const { token: socio } = await member();
    const later = await publish(token, { startsAt: inDays(3) });
    const draft = await publish(token, { draft: true });
    const live = await publish(token);
    expect([later.status, draft.status, live.status]).toEqual(["SCHEDULED", "DRAFT", "ACTIVE"]);
    expect((await catalog(socio)).map((r: { id: string }) => r.id)).toEqual([`promo_${live.id}`]);
    await claim(socio, later.id).expect(404);
    await claim(socio, draft.id).expect(404);

    const ended = await api().post(`/retailer/promotions/${live.id}/end`).set(bearer(token)).expect(200);
    expect(ended.body.status).toBe("ENDED");
    await claim(socio, live.id).expect(404);
    await api().patch(`/retailer/promotions/${live.id}`).set(bearer(token)).send({ active: true }).expect(409);
  });

  it("emite el cupón con su tipo y lo que recibe el socio", async () => {
    const { token } = await shop();
    const { token: socio } = await member();
    const { id } = await publish(token, { type: "DISCOUNT", value: "20%" });
    expect(await catalog(socio)).toMatchObject([{ value: "20%", campaign: null }]);
    await claim(socio, id).expect(201);
    const wallet = await api().get("/wallet").set(bearer(socio)).expect(200);
    expect(wallet.body.activeCoupons).toMatchObject([{ type: "DISCOUNT", value: "20%" }]);
  });

  it("nunca entrega más cupones que el límite, aunque los pidan a la vez", async () => {
    const { token } = await shop();
    const { id } = await publish(token, { maxClaims: 2 });
    const members = await Promise.all([1, 2, 3, 4, 5].map((n) => member(100, `socio${n}@test.com`)));
    const results = await Promise.all(members.map((m) => claim(m.token, id)));
    expect(results.filter((r) => r.status === 201)).toHaveLength(2);
    expect(await prisma.promotion.findUniqueOrThrow({ where: { id } })).toMatchObject({ claimed: 2 });
    expect(await prisma.userCoupon.count()).toBe(2);
    // Whoever got none keeps the points.
    expect(await prisma.user.count({ where: { points: 100 } })).toBe(3);

    const [listed] = (await api().get("/retailer/promotions").set(bearer(token)).expect(200)).body;
    expect(listed).toMatchObject({ status: "SOLD_OUT", claimed: 2, maxClaims: 2 });
    await api().patch(`/retailer/promotions/${id}`).set(bearer(token)).send({ maxClaims: 1 }).expect(409);
    const raised = await api().patch(`/retailer/promotions/${id}`).set(bearer(token)).send({ maxClaims: 3 }).expect(200);
    expect(raised.body).toMatchObject({ status: "ACTIVE", maxClaims: 3 });
    await claim(members[results.findIndex((r) => r.status !== 201)].token, id).expect(201);
  });

  it("no gasta el límite cuando el mismo socio la pide dos veces", async () => {
    const { token } = await shop();
    const { token: socio } = await member();
    const { id } = await publish(token, { maxClaims: 5 });
    const results = await Promise.all([claim(socio, id), claim(socio, id), claim(socio, id)]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 409, 409]);
    expect(await prisma.promotion.findUniqueOrThrow({ where: { id } })).toMatchObject({ claimed: 1 });
  });

  it("solo la ven y la obtienen los niveles elegidos", async () => {
    const { token } = await shop();
    const { id } = await publish(token, { minTier: "GOLD" });
    const silver = await member(500, "silver@test.com");
    const gold = await member(6000, "gold@test.com");
    expect(await catalog(silver.token)).toEqual([]);
    const refused = await claim(silver.token, id).expect(409);
    expect(refused.body.error).toContain("nivel");
    expect(await prisma.user.findUniqueOrThrow({ where: { id: silver.userId } })).toMatchObject({ points: 500 });
    expect(await catalog(gold.token)).toHaveLength(1);
    await claim(gold.token, id).expect(201);
  });

  it("se puede cambiar hasta que un socio la obtiene", async () => {
    const { token } = await shop();
    const { token: socio } = await member();
    const { id } = await publish(token, { maxClaims: 10 });
    const edit = (over: object) => api().put(`/retailer/promotions/${id}`).set(bearer(token)).send(offer(over));
    expect((await edit({ title: "Latte caliente", pointsCost: 80 }).expect(200)).body).toMatchObject({ title: "Latte caliente", pointsCost: 80, maxClaims: null });
    await edit({ draft: true }).expect(409);
    await claim(socio, id, 80).expect(201);
    await edit({ pointsCost: 10 }).expect(409);
    expect(await prisma.promotion.findUniqueOrThrow({ where: { id } })).toMatchObject({ pointsCost: 80 });
  });

  it("no cambia una promoción con canjes que la versión anterior no contó", async () => {
    const { token } = await shop();
    const { userId } = await member();
    const { id } = await publish(token);
    await prisma.promotionRedemption.create({ data: { plazaId: TEST_PLAZA_ID, promotionId: id, userId } });
    await api().put(`/retailer/promotions/${id}`).set(bearer(token)).send(offer({ title: "Cena" })).expect(409);
  });

  it("cambiarla mientras un socio la obtiene nunca entrega algo distinto de lo que pagó", async () => {
    const { token } = await shop();
    const { token: socio } = await member();
    const { id } = await publish(token);
    const [claimed, edited] = await Promise.all([
      claim(socio, id),
      api().put(`/retailer/promotions/${id}`).set(bearer(token)).send(offer({ title: "Cena", pointsCost: 400 })),
    ]);
    // Exactly one of them wins.
    expect([claimed.status, edited.status]).toEqual(claimed.status === 201 ? [201, 409] : [409, 200]);
    const coupon = await prisma.coupon.findUnique({ where: { id: `promo_${id}` } });
    expect(coupon?.title ?? null).toBe(claimed.status === 201 ? "Latte frío" : null);
  });

  it("publica o elimina un borrador, y nunca elimina una publicada", async () => {
    const { token } = await shop();
    const draft = await publish(token, { draft: true });
    await api().patch(`/retailer/promotions/${draft.id}`).set(bearer(token)).send({ active: false }).expect(409);
    const published = await api().put(`/retailer/promotions/${draft.id}`).set(bearer(token)).send(offer()).expect(200);
    expect(published.body.status).toBe("ACTIVE");
    await api().delete(`/retailer/promotions/${draft.id}`).set(bearer(token)).expect(404);
    const other = await publish(token, { draft: true });
    await api().delete(`/retailer/promotions/${other.id}`).set(bearer(token)).expect(200);
    expect(await prisma.promotion.count()).toBe(1);
  });

  it("rechaza fechas y límites que no tienen sentido", async () => {
    const { token } = await shop();
    for (const over of [
      { startsAt: inDays(21) }, { startsAt: inDays(-5) }, { startsAt: "ayer" }, { maxClaims: 0 }, { maxClaims: 1.5 }, { minTier: "SILVER" }, { title: "a\0b" }, { type: "GIFT" }, { value: "" },
    ]) {
      await api().post("/retailer/promotions").set(bearer(token)).send(offer(over)).expect(400);
    }
    await api().post("/retailer/promotions").set(bearer(token)).send(offer({ expiresAt: inDays(-0.5) })).expect(400);
    expect(await prisma.promotion.count()).toBe(0);
    // Without a start date the current one counts.
    const { id } = await publish(token, { startsAt: inDays(10) });
    await api().put(`/retailer/promotions/${id}`).set(bearer(token)).send(offer({ expiresAt: inDays(5) })).expect(400);
  });

  it("da los resultados: obtenidos, usados, puntos, nivel y semana", async () => {
    const { token } = await shop();
    const { id } = await publish(token, { maxClaims: 60 });
    await prisma.promotion.update({ where: { id }, data: { startsAt: new Date(Date.now() - 8 * DAY) } });
    const a = await member(500, "a@test.com");
    const b = await member(6000, "b@test.com");
    const coupon = await claim(a.token, id).expect(201);
    await claim(b.token, id).expect(201);
    await prisma.userCoupon.updateMany({ where: { userId: b.userId }, data: { assignedAt: new Date(Date.now() - 7 * DAY) } });
    expect((await redeemCoupon(a.token, coupon.body.id, token)).status).toBe(200);

    const { body } = await api().get(`/retailer/promotions/${id}`).set(bearer(token)).expect(200);
    expect(body.results).toMatchObject({
      obtained: 2, used: 1, toUse: 1, pointsRedeemed: 200,
      byTier: [{ tier: "SILVER", obtained: 1 }, { tier: "GOLD", obtained: 1 }, { tier: "PLATINUM", obtained: 0 }],
    });
    expect(body.results.weeks.map((w: { obtained: number }) => w.obtained)).toEqual([1, 1]);
  });

  it("un locatario no ve ni cambia las de otro", async () => {
    const a = await shop();
    const b = await shop("Librería", "b@test.com");
    const { id } = await publish(a.token);
    const draft = await publish(a.token, { draft: true });
    await api().get(`/retailer/promotions/${id}`).set(bearer(b.token)).expect(404);
    await api().put(`/retailer/promotions/${id}`).set(bearer(b.token)).send(offer()).expect(404);
    await api().patch(`/retailer/promotions/${id}`).set(bearer(b.token)).send({ active: false }).expect(404);
    await api().post(`/retailer/promotions/${id}/end`).set(bearer(b.token)).expect(404);
    await api().delete(`/retailer/promotions/${draft.id}`).set(bearer(b.token)).expect(404);
    const admin = await createAdmin();
    // The plaza sees what is published, never the drafts.
    expect((await api().get("/admin/promotions").set(bearer(admin)).expect(200)).body.map((p: { id: string }) => p.id)).toEqual([id]);
  });
});

describe("campañas de la plaza", () => {
  const plan = (storeIds: string[], over: object = {}) => ({
    name: "Cuesta de enero", description: "Gasta menos en tus locales.", request: "Un descuento de al menos 15%.",
    startsAt: inDays(5), endsAt: inDays(30), respondBy: inDays(4), storeIds, draft: false, ...over,
  });
  async function setup(over: object = {}) {
    const admin = await createAdmin();
    const a = await shop();
    const b = await shop("Librería", "b@test.com");
    const { body } = await api().post("/admin/campaigns").set(bearer(admin)).send(plan([a.store.id, b.store.id], over)).expect(201);
    return { admin, a, b, id: body.id as string };
  }
  const answer = (token: string, id: string, body: object) => api().post(`/retailer/campaigns/${id}/answer`).set(bearer(token)).send(body);
  const begin = (id: string) => prisma.plazaCampaign.update({ where: { id }, data: { startsAt: new Date(Date.now() - DAY) } });

  it("invita, cada locatario se suma con su promoción y el socio las ve juntas", async () => {
    const { admin, a, b, id } = await setup();
    const { token: socio } = await member();
    const promo = await publish(a.token);

    const [invitation] = (await api().get("/retailer/campaigns").set(bearer(a.token)).expect(200)).body;
    expect(invitation).toMatchObject({ id, name: "Cuesta de enero", request: "Un descuento de al menos 15%.", answer: "INVITED", canAnswer: true });
    expect((await answer(a.token, id, { participate: true, promotionId: promo.id }).expect(200)).body).toMatchObject({ answer: "JOINED", promotion: { id: promo.id } });
    await answer(b.token, id, { participate: false }).expect(200);

    const detail = await api().get(`/retailer/campaigns/${id}`).set(bearer(a.token)).expect(200);
    expect(detail.body).toMatchObject({ invited: 2, joined: 1 });

    // Not started yet: the promotion is offered on its own.
    expect(await catalog(socio)).toMatchObject([{ campaign: null }]);
    await begin(id);
    expect(await catalog(socio)).toMatchObject([{ campaign: { id, name: "Cuesta de enero", description: "Gasta menos en tus locales." } }]);

    const coupon = await claim(socio, promo.id).expect(201);
    await redeemCoupon(socio, coupon.body.id, a.token);
    const results = await api().get(`/admin/campaigns/${id}`).set(bearer(admin)).expect(200);
    expect(results.body).toMatchObject({ status: "ACTIVE", invited: 2, joined: 1, declined: 1, pending: 0, obtained: 1, used: 1, points: 100 });
    expect(results.body.stores).toMatchObject([
      { name: "Café", answer: "JOINED", promotion: { title: "Latte frío" }, obtained: 1, used: 1 },
      { name: "Librería", answer: "DECLINED", promotion: null, obtained: 0 },
    ]);
  });

  it("solo cuenta lo obtenido durante la campaña", async () => {
    const { admin, a, id } = await setup();
    const { token: socio, userId } = await member();
    const promo = await publish(a.token);
    await answer(a.token, id, { participate: true, promotionId: promo.id }).expect(200);
    await claim(socio, promo.id).expect(201);
    expect((await api().get("/admin/campaigns").set(bearer(admin)).expect(200)).body).toMatchObject([{ obtained: 0 }]);
    await begin(id);
    expect((await api().get("/admin/campaigns").set(bearer(admin)).expect(200)).body).toMatchObject([{ obtained: 1 }]);
    await prisma.userCoupon.updateMany({ where: { userId }, data: { assignedAt: new Date(Date.now() - 3 * DAY) } });
    expect((await api().get("/admin/campaigns").set(bearer(admin)).expect(200)).body).toMatchObject([{ obtained: 0 }]);
  });

  it("solo acepta una promoción propia, publicada, activa y en las fechas", async () => {
    const { a, b, id } = await setup();
    const join = (promotionId: string) => answer(a.token, id, { participate: true, promotionId });
    await join((await publish(b.token)).id).expect(404);
    await join((await publish(a.token, { draft: true })).id).expect(404);
    await join((await publish(a.token, { expiresAt: inDays(3) })).id).expect(409);
    await join((await publish(a.token, { startsAt: inDays(31), expiresAt: inDays(40) })).id).expect(409);
    const paused = await publish(a.token);
    await api().patch(`/retailer/promotions/${paused.id}`).set(bearer(a.token)).send({ active: false }).expect(200);
    await join(paused.id).expect(409);
    await answer(a.token, id, { participate: true }).expect(400);
    expect(await prisma.campaignInvitation.count({ where: { status: "JOINED" } })).toBe(0);
    // Its dates cannot be moved out of the campaign once it joined.
    const good = await publish(a.token);
    await join(good.id).expect(200);
    await api().put(`/retailer/promotions/${good.id}`).set(bearer(a.token)).send(offer({ expiresAt: inDays(2) })).expect(409);
  });

  it("puede cambiar de opinión antes de empezar; después solo sumarse", async () => {
    const { a, b, id } = await setup();
    const promo = await publish(a.token);
    const join = { participate: true, promotionId: promo.id };
    await answer(a.token, id, join).expect(200);
    await answer(a.token, id, { participate: false }).expect(200);
    await answer(a.token, id, join).expect(200);
    await begin(id);
    await answer(a.token, id, { participate: false }).expect(409);
    await answer(b.token, id, { participate: false }).expect(200);
    await answer(b.token, id, { participate: true, promotionId: (await publish(b.token)).id }).expect(200);
  });

  it("una promoción participa en una sola campaña a la vez y se repone si terminó", async () => {
    const { admin, a, id } = await setup();
    const promo = await publish(a.token);
    await answer(a.token, id, { participate: true, promotionId: promo.id }).expect(200);
    const { body: other } = await api().post("/admin/campaigns").set(bearer(admin)).send(plan([a.store.id], { name: "Otra" })).expect(201);
    const refused = await answer(a.token, other.id, { participate: true, promotionId: promo.id }).expect(409);
    expect(refused.body.error).toContain("Cuesta de enero");
    expect((await api().get(`/retailer/campaigns/${other.id}`).set(bearer(a.token)).expect(200)).body.promotions).toMatchObject([{ busyWith: "Cuesta de enero" }]);

    await begin(id);
    const { token: socio } = await member();
    await claim(socio, promo.id).expect(201);
    const spare = await publish(a.token, { title: "Té", pointsCost: 50 });
    await answer(a.token, id, { participate: true, promotionId: spare.id }).expect(409);
    await api().post(`/retailer/promotions/${promo.id}/end`).set(bearer(a.token)).expect(200);
    await answer(a.token, id, { participate: false }).expect(409);
    expect((await api().get(`/retailer/campaigns/${id}`).set(bearer(a.token)).expect(200)).body).toMatchObject({ canAnswer: true });
    await answer(a.token, id, { participate: true, promotionId: spare.id }).expect(200);
    // The coupons of the one that ended still count.
    await claim(socio, spare.id, 50).expect(201);
    const { body } = await api().get(`/admin/campaigns/${id}`).set(bearer(admin)).expect(200);
    expect(body).toMatchObject({ obtained: 2, points: 150 });
    expect(body.stores).toMatchObject([{ promotion: { title: "Té" }, obtained: 2 }, { name: "Librería", obtained: 0 }]);
  });

  it("la fecha para responder orienta, y nadie se suma a una terminada", async () => {
    const { admin, a, id } = await setup();
    const promo = await publish(a.token);
    await prisma.plazaCampaign.update({ where: { id }, data: { respondBy: new Date(Date.now() - DAY) } });
    await api().post(`/admin/campaigns/${id}/end`).set(bearer(admin)).expect(200);
    await api().post(`/admin/campaigns/${id}/end`).set(bearer(admin)).expect(409);
    await answer(a.token, id, { participate: true, promotionId: promo.id }).expect(409);
    // The retailer's own promotion goes on.
    expect(await prisma.promotion.findUniqueOrThrow({ where: { id: promo.id } })).toMatchObject({ endedAt: null });
  });

  it("un borrador no llega a los locatarios hasta que se envía", async () => {
    const { admin, a, b, id } = await setup({ draft: true });
    expect((await api().get("/retailer/campaigns").set(bearer(a.token)).expect(200)).body).toEqual([]);
    await api().get(`/retailer/campaigns/${id}`).set(bearer(a.token)).expect(404);
    await answer(a.token, id, { participate: false }).expect(404);
    await api().put(`/admin/campaigns/${id}`).set(bearer(admin)).send(plan([a.store.id])).expect(200);
    expect((await api().get("/retailer/campaigns").set(bearer(a.token)).expect(200)).body).toHaveLength(1);
    expect((await api().get("/retailer/campaigns").set(bearer(b.token)).expect(200)).body).toEqual([]);
    await api().delete(`/admin/campaigns/${id}`).set(bearer(admin)).expect(404);

    // Once sent: texts and more stores, but not the dates.
    await api().put(`/admin/campaigns/${id}`).set(bearer(admin)).send({ endsAt: inDays(90) }).expect(400);
    await api().put(`/admin/campaigns/${id}`).set(bearer(admin)).send({ name: "Enero", storeIds: [a.store.id, b.store.id] }).expect(200);
    expect((await api().get(`/admin/campaigns/${id}`).set(bearer(admin)).expect(200)).body).toMatchObject({ name: "Enero", invited: 2 });
  });

  it("elimina un borrador con sus invitaciones", async () => {
    const { admin, id } = await setup({ draft: true });
    await api().delete(`/admin/campaigns/${id}`).set(bearer(admin)).expect(200);
    expect(await prisma.campaignInvitation.count()).toBe(0);
  });

  it("recuerda una vez al día a quien no ha respondido", async () => {
    const { admin, a, b, id } = await setup();
    await answer(b.token, id, { participate: false }).expect(200);
    const remind = () => api().post(`/admin/campaigns/${id}/remind`).set(bearer(admin)).expect(200);
    expect((await remind()).body).toEqual({ reminded: 1 });
    expect((await remind()).body).toEqual({ reminded: 0 });
    expect((await api().get("/retailer/campaigns").set(bearer(a.token)).expect(200)).body).toMatchObject([{ reminded: true }]);
    expect((await api().get("/retailer/campaigns").set(bearer(b.token)).expect(200)).body).toMatchObject([{ reminded: false }]);
  });

  it("solo invita a locales activos con acceso", async () => {
    const admin = await createAdmin();
    const { store } = await shop();
    const without = await createStore({ name: "Sin acceso" });
    const send = (ids: string[], over: object = {}) => api().post("/admin/campaigns").set(bearer(admin)).send(plan(ids, over));
    await send([]).expect(400);
    await send([store.id, without.id]).expect(400);
    await send([store.id], { endsAt: inDays(1) }).expect(400);
    await send([store.id], { respondBy: inDays(31) }).expect(400);
    await prisma.store.update({ where: { id: store.id }, data: { active: false } });
    await send([store.id]).expect(400);
    expect(await prisma.plazaCampaign.count()).toBe(0);
  });

  it("otra plaza no la ve, no la cambia ni puede invitar locales ajenos", async () => {
    const { a, id } = await setup();
    const other = await createPlaza("otra");
    const otherAdmin = await createAdmin("otra@test.com", other.id);
    const otherStore = await createStore({ plazaId: other.id, name: "Ajeno" });
    const otherShop = await createRetailer(otherStore.id, "ajeno@test.com");
    expect((await api().get("/admin/campaigns").set(bearer(otherAdmin)).expect(200)).body).toEqual([]);
    await api().get(`/admin/campaigns/${id}`).set(bearer(otherAdmin)).expect(404);
    await api().put(`/admin/campaigns/${id}`).set(bearer(otherAdmin)).send({ name: "Robo" }).expect(404);
    await api().post(`/admin/campaigns/${id}/end`).set(bearer(otherAdmin)).expect(404);
    await api().post(`/admin/campaigns/${id}/remind`).set(bearer(otherAdmin)).expect(404);
    await api().post("/admin/campaigns").set(bearer(otherAdmin)).send(plan([a.store.id])).expect(400);
    expect((await api().get("/retailer/campaigns").set(bearer(otherShop)).expect(200)).body).toEqual([]);
    await api().get(`/retailer/campaigns/${id}`).set(bearer(otherShop)).expect(404);
    await answer(otherShop, id, { participate: false }).expect(404);
    // The database refuses it too.
    await expect(prisma.campaignInvitation.create({ data: { campaignId: id, storeId: otherStore.id, plazaId: TEST_PLAZA_ID } })).rejects.toThrow();
    const promo = await publish(a.token);
    const b = await prisma.store.findFirstOrThrow({ where: { name: "Librería" } });
    await expect(prisma.campaignInvitation.update({
      where: { campaignId_storeId: { campaignId: id, storeId: b.id } }, data: { status: "JOINED", promotionId: promo.id },
    })).rejects.toThrow();
  });
});

describe("acceso propio del locatario", () => {
  it("la plaza lo da a un local que no lo tiene y queda ligado a esa plaza", async () => {
    const admin = await createAdmin();
    const store = await createStore({ name: "Sin acceso" });
    const give = (body: object) => api().post(`/admin/stores/${store.id}/access`).set(bearer(admin)).send(body);
    await give({ name: "Luz", email: "no-es-correo" }).expect(400);
    const { body } = await give({ name: "Luz", email: "luz@test.com" }).expect(201);
    await give({ name: "Otra", email: "otra@test.com" }).expect(409);

    const login = await api().post("/retailer/auth/login").send({ email: "luz@test.com", password: body.temporaryPassword }).expect(200);
    const changed = await api().post("/retailer/auth/password").set(bearer(login.body.token))
      .send({ currentPassword: body.temporaryPassword, newPassword: "clave-nueva-123" }).expect(200);
    const me = await api().get("/retailer/me").set(bearer(changed.body.token)).expect(200);
    expect(me.body.store).toMatchObject({ id: store.id, plazaId: TEST_PLAZA_ID });

    // Lost password: a new temporary one closes the open session.
    const reset = await api().post(`/admin/stores/${store.id}/temporary-password`).set(bearer(admin)).expect(200);
    await api().get("/retailer/me").set(bearer(changed.body.token)).expect(401);
    await api().post("/retailer/auth/login").send({ email: "luz@test.com", password: "clave-nueva-123" }).expect(401);
    await api().post("/retailer/auth/login").send({ email: "luz@test.com", password: reset.body.temporaryPassword }).expect(200);
  });

  it("una plaza no da ni renueva el acceso de un local de otra", async () => {
    const { store } = await shop();
    const empty = await createStore({ name: "Vacío" });
    const other = await createPlaza("otra");
    const otherAdmin = await createAdmin("otra@test.com", other.id);
    await api().post(`/admin/stores/${empty.id}/access`).set(bearer(otherAdmin)).send({ name: "Luz", email: "luz@test.com" }).expect(404);
    await api().post(`/admin/stores/${store.id}/temporary-password`).set(bearer(otherAdmin)).expect(404);
    expect(await prisma.retailer.count()).toBe(1);
  });
});
