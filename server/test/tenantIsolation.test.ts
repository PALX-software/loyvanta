import fs from "node:fs";
import path from "node:path";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import app from "../src/app";
import { prisma } from "../src/lib/prisma";
import { resetAuthRateLimits } from "../src/lib/authRateLimit";
import { tenantDb, TenantScopeError } from "../src/lib/tenant";
import { runTool } from "../src/assistant/tools";
import { PLAZA_AUDIENCE, signAuthToken } from "../src/middleware/auth";
import { signSuperAdminToken } from "../src/middleware/superadmin";
import { api, bearer, createPlaza, resetDb, TEST_PLAZA_ID, TEST_PLAZA_SLUG } from "./helpers";

// Two complete plazas, A (plaza-test) and B (plaza-b). Every check below is made by an actor of
// A against data of B, often passing B's ids in the path or body. None may read, list, count,
// change or redeem anything of B. B's state is compared before and after at the end.

const SECRET = process.env.JWT_SECRET as string;
const HASH = bcrypt.hashSync("secret123", 4);
const EMAIL = "ana@test.com"; // the same e-mail has one account in each plaza

interface World {
  plazaId: string;
  slug: string;
  admin: { id: string; token: string };
  retailer: { id: string; token: string };
  store: { id: string };
  member: { id: string; token: string; memberCode: string };
  reward: { id: string };
  plazaCoupon: { id: string };
  userCoupon: { id: string };
  promotion: { id: string };
  alert: { id: string };
}

const A = {} as World;
const B = {} as World;

async function login(path: string, body: object) {
  const res = await api().post(path).send(body);
  expect(res.status, `${path} ${JSON.stringify(body)}`).toBe(200);
  return res.body.token as string;
}

async function buildPlaza(world: World, plazaId: string, slug: string, tag: string, lat: number) {
  world.plazaId = plazaId;
  world.slug = slug;
  const store = await prisma.store.create({ data: { plazaId, name: `Tienda ${tag}`, category: "Moda", latitude: lat, longitude: -99.2 } });
  world.store = { id: store.id };
  const retailer = await prisma.retailer.create({ data: { name: `Comercio ${tag}`, email: `shop-${tag}@test.com`, passwordHash: HASH, storeId: store.id } });
  world.retailer = { id: retailer.id, token: await login("/retailer/auth/login", { email: `shop-${tag}@test.com`, password: "secret123" }) };
  const admin = await prisma.admin.create({ data: { plazaId, name: `Admin ${tag}`, email: `admin-${tag}@test.com`, passwordHash: HASH } });
  world.admin = { id: admin.id, token: await login("/admin/auth/login", { email: `admin-${tag}@test.com`, password: "secret123" }) };

  const reg = await api().post("/auth/register").send({ plazaSlug: slug, name: `Ana ${tag}`, email: EMAIL, password: "secret123" });
  expect(reg.status).toBe(201);
  const member = await prisma.user.findUniqueOrThrow({ where: { id: reg.body.user.id } });
  world.member = { id: member.id, token: reg.body.token, memberCode: member.memberCode };

  const inDays = (d: number) => new Date(Date.now() + d * 86_400_000);
  world.reward = await prisma.coupon.create({
    data: { plazaId, title: `Recompensa ${tag}`, description: "x", type: "PERK", value: "1", storeId: store.id, pointsCost: 10, expiresAt: inDays(30) },
    select: { id: true },
  });
  world.plazaCoupon = await prisma.coupon.create({
    data: { plazaId, title: `Cupón de plaza ${tag}`, description: "x", type: "CASHBACK", value: "$10", expiresAt: inDays(30) },
    select: { id: true },
  });
  world.userCoupon = await prisma.userCoupon.create({ data: { plazaId, userId: member.id, couponId: world.plazaCoupon.id }, select: { id: true } });

  const promo = await api().post("/retailer/promotions").set(bearer(world.retailer.token))
    .send({ title: `Promo ${tag}`, description: "Promoción", pointsCost: 50, expiresAt: inDays(10).toISOString() });
  expect(promo.status).toBe(201);
  world.promotion = { id: promo.body.id };

  // A purchase registered through the API (ledger, balance, tier).
  const award = await api().post("/retailer/points/award").set(bearer(world.retailer.token)).send({ memberCode: member.memberCode, amountSpent: tag === "A" ? 100 : 700 });
  expect(award.status).toBe(200);

  world.alert = await prisma.fraudAlert.create({ data: { plazaId, storeId: store.id, userId: member.id, kind: "LARGE_TICKET", detail: { amountSpent: 1 } }, select: { id: true } });
  await prisma.assistantRun.create({
    data: {
      plazaId, role: "user", actorId: member.id, question: `Pregunta ${tag}`, model: "m", latencyMs: 1, modelLatencyMs: 1, toolLatencyMs: 0,
      steps: 1, toolCalls: [], sources: [],
    },
  });
}

/** Everything of plaza B that a request from A could change. */
async function snapshotB() {
  const [user, store, coupons, userCoupons, promotions, alerts, ledger, admins, plaza] = await Promise.all([
    prisma.user.findUniqueOrThrow({ where: { id: B.member.id } }),
    prisma.store.findUniqueOrThrow({ where: { id: B.store.id } }),
    prisma.coupon.findMany({ where: { plazaId: B.plazaId }, orderBy: { id: "asc" } }),
    prisma.userCoupon.findMany({ where: { plazaId: B.plazaId }, orderBy: { id: "asc" } }),
    prisma.promotion.findMany({ where: { plazaId: B.plazaId }, orderBy: { id: "asc" } }),
    prisma.fraudAlert.findMany({ where: { plazaId: B.plazaId }, orderBy: { id: "asc" } }),
    prisma.pointsTransaction.findMany({ where: { plazaId: B.plazaId }, orderBy: { id: "asc" } }),
    prisma.admin.findMany({ where: { plazaId: B.plazaId }, orderBy: { id: "asc" } }),
    prisma.plaza.findUniqueOrThrow({ where: { id: B.plazaId } }),
  ]);
  return { user, store, coupons, userCoupons, promotions, alerts, ledger, admins, plaza, events: await prisma.fraudAlertEvent.count({ where: { plazaId: B.plazaId } }) };
}

let before: Awaited<ReturnType<typeof snapshotB>>;

beforeAll(async () => {
  await resetDb();
  const other = await createPlaza("plaza-b");
  await buildPlaza(A, TEST_PLAZA_ID, TEST_PLAZA_SLUG, "A", 19.44);
  await buildPlaza(B, other.id, "plaza-b", "B", 20.67);
  before = await snapshotB();
});

afterAll(async () => {
  await resetDb();
  await prisma.$disconnect();
});

const json = (body: unknown) => JSON.stringify(body);

describe("cuentas de socio por plaza", () => {
  it("el mismo correo en dos plazas son dos cuentas con saldos separados", async () => {
    expect(A.member.id).not.toBe(B.member.id);
    expect(A.member.memberCode).not.toBe(B.member.memberCode);
    const walletA = (await api().get("/wallet").set(bearer(A.member.token))).body;
    const walletB = (await api().get("/wallet").set(bearer(B.member.token))).body;
    expect(walletA).toMatchObject({ memberCode: A.member.memberCode, points: 100 });
    expect(walletB).toMatchObject({ memberCode: B.member.memberCode, points: 700 });

    // Login picks the account by plaza; the token only opens that account.
    const loginA = await api().post("/auth/login").send({ plazaSlug: TEST_PLAZA_SLUG, email: EMAIL, password: "secret123" });
    const loginB = await api().post("/auth/login").send({ plazaSlug: "plaza-b", email: EMAIL, password: "secret123" });
    expect(loginA.body.user.id).toBe(A.member.id);
    expect(loginB.body.user.id).toBe(B.member.id);
    expect(loginA.body.plaza).toEqual({ id: A.plazaId, slug: TEST_PLAZA_SLUG, name: "Plaza de pruebas", city: null, logoUrl: null });
    expect((await api().get("/wallet").set(bearer(loginB.body.token))).body.points).toBe(700);

    // Registering again in the same plaza is refused; in a third plaza it is a new account.
    expect((await api().post("/auth/register").send({ plazaSlug: "plaza-b", name: "Ana", email: EMAIL, password: "x123456" })).status).toBe(409);
  });

  it("inicio de sesión: el mismo 401 para plaza inexistente, correo inexistente y contraseña incorrecta", async () => {
    const attempts = [
      { plazaSlug: "no-existe", email: EMAIL, password: "secret123" },
      { plazaSlug: TEST_PLAZA_SLUG, email: "nadie@test.com", password: "secret123" },
      { plazaSlug: TEST_PLAZA_SLUG, email: EMAIL, password: "incorrecta" },
    ];
    const bodies = [];
    for (const body of attempts) {
      const res = await api().post("/auth/login").send(body);
      expect(res.status).toBe(401);
      bodies.push(res.body);
    }
    expect(new Set(bodies.map(json)).size).toBe(1);
    expect((await api().post("/auth/login").send({ email: EMAIL, password: "secret123" })).status).toBe(400);
  });

  it("registro solo en plazas activas y existentes", async () => {
    const draft = await createPlaza("plaza-borrador", "DRAFT");
    for (const plazaSlug of ["no-existe", draft.slug]) {
      const res = await api().post("/auth/register").send({ plazaSlug, name: "Beto", email: "beto@test.com", password: "secret123" });
      expect(res.status).toBe(400);
      expect(res.body.code).toBe("PLAZA_NOT_AVAILABLE");
    }
    expect(await prisma.user.count({ where: { email: "beto@test.com" } })).toBe(0);
    await prisma.plaza.delete({ where: { id: draft.id } });
  });

  it("GET /public/plazas: solo plazas activas y solo datos públicos", async () => {
    await prisma.plaza.update({ where: { id: B.plazaId }, data: { taxId: "RFC010101AAA", managerEmail: "gerencia@b.test", managerPhone: "5555" } });
    const draft = await createPlaza("plaza-oculta", "DRAFT");
    const res = await api().get("/public/plazas");
    expect(res.status).toBe(200);
    expect(res.body.map((p: { slug: string }) => p.slug).sort()).toEqual(["plaza-b", "plaza-test"]);
    for (const p of res.body) expect(Object.keys(p).sort()).toEqual(["city", "id", "logoUrl", "name", "slug"]);
    expect(json(res.body)).not.toMatch(/RFC010101AAA|gerencia@b\.test|5555/);
    await prisma.plaza.delete({ where: { id: draft.id } });
    await prisma.plaza.update({ where: { id: B.plazaId }, data: { taxId: null, managerEmail: null, managerPhone: null } });
  });
});

describe("socio de A contra datos de B", () => {
  it("billetera, historial, cupones y recompensas solo de su plaza", async () => {
    const token = A.member.token;
    const wallet = (await api().get("/wallet").set(bearer(token))).body;
    expect(json(wallet)).not.toContain("Cupón de plaza B");
    expect(wallet.activeCoupons.map((c: { id: string }) => c.id)).toEqual([A.userCoupon.id]);

    const history = (await api().get("/wallet/history").set(bearer(token))).body;
    expect(history).toHaveLength(1);
    expect(json(history)).not.toContain("Tienda B");

    const rewards = (await api().get("/wallet/rewards").set(bearer(token))).body;
    expect(rewards.map((r: { id: string }) => r.id)).toEqual([A.reward.id, `promo_${A.promotion.id}`]);

    const coupons = (await api().get("/coupons").set(bearer(token))).body;
    expect(coupons.map((c: { id: string }) => c.id)).toEqual([A.userCoupon.id]);
  });

  it("no puede canjear la recompensa ni el cupón de B", async () => {
    const claim = await api().post(`/wallet/rewards/${B.reward.id}/claim`).set(bearer(A.member.token)).send({ pointsCost: 10 });
    expect(claim.status).toBe(404);
    const promo = await api().post(`/wallet/rewards/promo_${B.promotion.id}/claim`).set(bearer(A.member.token)).send({ pointsCost: 50 });
    expect(promo.status).toBe(404);
    expect(await prisma.promotionRedemption.count({ where: { userId: A.member.id } })).toBe(0);
    expect((await api().post(`/coupons/${B.userCoupon.id}/code`).set(bearer(A.member.token))).status).toBe(404);
    expect((await api().get(`/coupons/${B.userCoupon.id}`).set(bearer(A.member.token))).status).toBe(404);
    // Un código de B no existe para los locales de A.
    const code = (await api().post(`/coupons/${B.userCoupon.id}/code`).set(bearer(B.member.token)).expect(200)).body.code;
    for (const path of ["check", "redeem"]) {
      expect((await api().post(`/retailer/coupons/${path}`).set(bearer(A.retailer.token)).send({ code })).body.code).toBe("CODE_NOT_FOUND");
    }
    expect((await prisma.user.findUniqueOrThrow({ where: { id: A.member.id } })).points).toBe(100);
  });

  it("directorio, categorías y check-in solo con tiendas de su plaza", async () => {
    const stores = (await api().get("/stores").set(bearer(A.member.token))).body;
    expect(stores.map((s: { id: string }) => s.id)).toEqual([A.store.id]);
    // ?plaza of another plaza is ignored when there is a session.
    const forced = (await api().get("/stores?plaza=plaza-b").set(bearer(A.member.token))).body;
    expect(forced.map((s: { id: string }) => s.id)).toEqual([A.store.id]);
    // Standing at B's store does not check in at B.
    const checkin = await api().post("/points/checkin").set(bearer(A.member.token)).send({ latitude: 20.67, longitude: -99.2 });
    expect(checkin.body).toMatchObject({ checkedIn: false, reason: "OUT_OF_RANGE", nearestStore: { name: "Tienda A" } });
    expect((await api().get("/auth/plaza").set(bearer(A.member.token))).body).toMatchObject({ id: A.plazaId, slug: TEST_PLAZA_SLUG });
  });

  it("Elite se lee de la cuenta del socio de esa plaza", async () => {
    await prisma.user.update({
      where: { id: B.member.id },
      data: { subscriptionStatus: "ACTIVE", subscriptionRenewsAt: new Date(Date.now() + 20 * 86_400_000) },
    });
    expect((await api().get("/member/elite").set(bearer(A.member.token))).body).toMatchObject({ isElite: false, status: "NONE" });
    expect((await api().get("/member/elite").set(bearer(B.member.token))).body).toMatchObject({ isElite: true });
    expect((await api().get("/wallet").set(bearer(A.member.token))).body.isElite).toBe(false);
    await prisma.user.update({ where: { id: B.member.id }, data: { subscriptionStatus: "NONE", subscriptionRenewsAt: null } });
  });
});

describe("comercio de A contra datos de B", () => {
  it("no puede abonar a un socio de B (su código no existe en A)", async () => {
    const res = await api().post("/retailer/points/award").set(bearer(A.retailer.token)).send({ memberCode: B.member.memberCode, amountSpent: 50 });
    expect(res.status).toBe(404);
    expect(res.body.code).toBe("MEMBER_NOT_FOUND");
    // Same with a retried idempotency key.
    const retry = await api().post("/retailer/points/award").set(bearer(A.retailer.token)).set("Idempotency-Key", "isolation-key-1")
      .send({ memberCode: B.member.memberCode, amountSpent: 50 });
    expect(retry.status).toBe(404);
  });

  it("no puede leer ni pausar la promoción de B", async () => {
    const list = (await api().get("/retailer/promotions").set(bearer(A.retailer.token))).body;
    expect(list.map((p: { id: string }) => p.id)).toEqual([A.promotion.id]);
    const patch = await api().patch(`/retailer/promotions/${B.promotion.id}`).set(bearer(A.retailer.token)).send({ active: false });
    expect(patch.status).toBe(404);
  });

  it("perfil y analíticas solo de su tienda", async () => {
    const me = (await api().get("/retailer/me").set(bearer(A.retailer.token))).body;
    expect(me.store.id).toBe(A.store.id);
    const analytics = (await api().get("/retailer/analytics").set(bearer(A.retailer.token))).body;
    expect(analytics).toMatchObject({ storeName: "Tienda A", visits: 1, uniqueCustomers: 1, pointsIssued: 100, activePromotions: 1 });
    const store = await api().patch("/retailer/store").set(bearer(A.retailer.token)).send({ tagline: "Hola", id: B.store.id });
    expect(store.status).toBe(200);
    expect(store.body.id).toBe(A.store.id);
  });
});

describe("administración de A contra datos de B", () => {
  it("el tablero solo cuenta su plaza", async () => {
    const m = (await api().get("/admin/metrics").set(bearer(A.admin.token))).body;
    expect(m).toMatchObject({ totalMembers: 1, totalStores: 1, activeStores: 1, totalVisits: 1, pointsIssued: 100, pointsRedeemed: 0 });
    expect(m.topStores.map((s: { storeId: string }) => s.storeId)).toEqual([A.store.id]);
    expect(m.hourlyTraffic.reduce((sum: number, h: { visits: number }) => sum + h.visits, 0)).toBe(1);
    const mB = (await api().get("/admin/metrics").set(bearer(B.admin.token))).body;
    expect(mB).toMatchObject({ totalMembers: 1, totalStores: 1, pointsIssued: 700 });
  });

  it("tiendas, promociones y alertas solo de su plaza", async () => {
    const stores = (await api().get("/admin/stores").set(bearer(A.admin.token))).body;
    expect(stores.map((s: { id: string }) => s.id)).toEqual([A.store.id]);
    const promos = (await api().get("/admin/promotions").set(bearer(A.admin.token))).body;
    expect(promos.map((p: { id: string }) => p.id)).toEqual([A.promotion.id]);
    const alerts = (await api().get("/admin/fraud-alerts?status=all").set(bearer(A.admin.token))).body;
    expect(alerts).toMatchObject({ total: 1, open: 1 });
    expect(alerts.items.map((a: { id: string }) => a.id)).toEqual([A.alert.id]);
  });

  it("no puede cambiar tiendas ni revisar alertas de B", async () => {
    const store = await api().patch(`/admin/stores/${B.store.id}`).set(bearer(A.admin.token)).send({ active: false, pointsPerUnit: 9 });
    expect(store.status).toBe(404);
    const alert = await api().patch(`/admin/fraud-alerts/${B.alert.id}`).set(bearer(A.admin.token)).send({ reviewed: true });
    expect(alert.status).toBe(404);
    // The admin's session is still valid after those 404s.
    expect((await api().get("/admin/stores").set(bearer(A.admin.token))).status).toBe(200);
  });

  it("perfil de plaza y nuevas tiendas en su propia plaza", async () => {
    expect((await api().get("/admin/plaza").set(bearer(A.admin.token))).body.id).toBe(A.plazaId);
    const created = await api().post("/admin/stores").set(bearer(A.admin.token)).send({ name: "Nueva A", category: "Hogar", plazaId: B.plazaId });
    expect(created.status).toBe(201);
    expect((await prisma.store.findUniqueOrThrow({ where: { id: created.body.id } })).plazaId).toBe(A.plazaId);
    await prisma.store.delete({ where: { id: created.body.id } });
  });

  it("métricas del asistente solo de su plaza", async () => {
    const metrics = (await api().get("/admin/assistant/metrics").set(bearer(A.admin.token))).body;
    expect(metrics.runs).toBe(1);
    expect(json(metrics)).not.toContain("Pregunta B");
  });
});

describe("asistente: herramientas acotadas a la plaza del token", () => {
  it("los KPI de la plaza y del socio no incluyen datos de B", async () => {
    const overview = (await runTool({ role: "admin", actorId: A.admin.id, plazaId: A.plazaId }, "get_plaza_overview", { period_days: 30 })).data as Record<string, unknown>;
    expect(overview).toMatchObject({ totalMembers: 1, visits: 1, pointsIssued: 100, stores: { total: 1, active: 1 } });
    const ranking = (await runTool({ role: "admin", actorId: A.admin.id, plazaId: A.plazaId }, "get_store_ranking", { period_days: 30, metric: "points", order: "desc", limit: 20, category: "" })).data as { ranking: { store: string }[] };
    expect(ranking.ranking.map((r) => r.store)).toEqual(["Tienda A"]);
    const trend = (await runTool({ role: "admin", actorId: A.admin.id, plazaId: A.plazaId }, "get_activity_trend", { period_days: 30, granularity: "day" })).data as { series: { pointsIssued: number }[] };
    expect(trend.series.reduce((s, r) => s + r.pointsIssued, 0)).toBe(100);
    const promos = (await runTool({ role: "admin", actorId: A.admin.id, plazaId: A.plazaId }, "get_promotion_performance", { limit: 20, only_active: false })).data as { title: string }[];
    expect(promos.map((p) => p.title)).toEqual(["Promo A"]);
    const tiers = (await runTool({ role: "admin", actorId: A.admin.id, plazaId: A.plazaId }, "get_tier_distribution", {})).data as { totalMembers: number };
    expect(tiers.totalMembers).toBe(1);
    const perf = (await runTool({ role: "retailer", actorId: A.retailer.id, plazaId: A.plazaId }, "get_my_store_performance", { period_days: 30 })).data as { current: { pointsIssued: number } };
    expect(perf.current.pointsIssued).toBe(100);
  });

  it("un actor con la plaza de otro contexto no encuentra su cuenta", async () => {
    await expect(runTool({ role: "user", actorId: A.member.id, plazaId: B.plazaId }, "get_my_wallet_summary", {})).rejects.toThrow();
    await expect(runTool({ role: "retailer", actorId: A.retailer.id, plazaId: B.plazaId }, "get_my_store_performance", { period_days: 7 })).rejects.toThrow();
  });
});

describe("tokens y estado de la plaza", () => {
  it("un token firmado con el plazaId de otra plaza no sirve", async () => {
    // Valid signature and the account's real password stamp, but the account does not belong
    // to that plaza.
    const stamp = async (where: Promise<{ passwordChangedAt: Date }>) => (await where).passwordChangedAt;
    const forged = signAuthToken(A.member.id, "user", B.plazaId, await stamp(prisma.user.findUniqueOrThrow({ where: { id: A.member.id } })));
    expect((await api().get("/wallet").set(bearer(forged))).status).toBe(401);
    const forgedAdmin = signAuthToken(A.admin.id, "admin", B.plazaId, await stamp(prisma.admin.findUniqueOrThrow({ where: { id: A.admin.id } })));
    expect((await api().get("/admin/metrics").set(bearer(forgedAdmin))).status).toBe(401);
    const forgedRetailer = signAuthToken(A.retailer.id, "retailer", B.plazaId, await stamp(prisma.retailer.findUniqueOrThrow({ where: { id: A.retailer.id } })));
    expect((await api().get("/retailer/me").set(bearer(forgedRetailer))).status).toBe(401);
  });

  it("un token alterado sin volver a firmar, sin plaza o sin audiencia no sirve", async () => {
    const [header, , signature] = A.member.token.split(".");
    const payload = jwt.decode(A.member.token) as Record<string, unknown>;
    const tampered = Buffer.from(JSON.stringify({ ...payload, plazaId: B.plazaId })).toString("base64url");
    expect((await api().get("/wallet").set(bearer(`${header}.${tampered}.${signature}`))).status).toBe(401);
    const noPlaza = jwt.sign({ sub: A.member.id, role: "user" }, SECRET, { audience: PLAZA_AUDIENCE });
    expect((await api().get("/wallet").set(bearer(noPlaza))).status).toBe(401);
    const legacy = jwt.sign({ sub: A.member.id, role: "user", plazaId: A.plazaId }, SECRET);
    expect((await api().get("/wallet").set(bearer(legacy))).status).toBe(401);
  });

  it("los tokens de plaza y de superadministrador no se cruzan", async () => {
    const superAdmin = await prisma.superAdmin.create({
      data: { name: "Op", email: "op@test.com", passwordHash: HASH, mustChangePassword: false, totpSecret: "JBSWY3DPEHPK3PXP", totpEnabledAt: new Date() },
    });
    const superToken = signSuperAdminToken(superAdmin.id, superAdmin.passwordChangedAt);
    expect((await api().get("/admin/metrics").set(bearer(superToken))).status).toBe(401);
    expect((await api().get("/wallet").set(bearer(superToken))).status).toBe(401);
    expect((await api().get("/superadmin/plazas").set(bearer(A.admin.token))).status).toBe(401);
    expect((await api().get("/superadmin/plazas").set(bearer(superToken))).status).toBe(200);
    await prisma.superAdmin.delete({ where: { id: superAdmin.id } });
  });

  it("una plaza SUSPENDED bloquea a todos sus actores con 403 PLAZA_SUSPENDED, sin afectar a la otra", async () => {
    await prisma.plaza.update({ where: { id: B.plazaId }, data: { status: "SUSPENDED" } });
    try {
      for (const [path, token] of [["/wallet", B.member.token], ["/retailer/me", B.retailer.token], ["/admin/metrics", B.admin.token], ["/stores", B.member.token], ["/auth/plaza", B.admin.token]]) {
        const res = await api().get(path).set(bearer(token));
        expect(res.status, path).toBe(403);
        expect(res.body.code, path).toBe("PLAZA_SUSPENDED");
      }
      const adminLogin = await api().post("/admin/auth/login").send({ email: "admin-B@test.com", password: "secret123" });
      expect(adminLogin.status).toBe(403);
      expect(adminLogin.body.code).toBe("PLAZA_SUSPENDED");
      expect(adminLogin.body.error).toBe("Tu plaza está suspendida. Comunícate con el equipo de Loyvanta.");
      expect((await api().post("/retailer/auth/login").send({ email: "shop-B@test.com", password: "secret123" })).body.code).toBe("PLAZA_SUSPENDED");
      const staff = await api().get("/retailer/me").set(bearer(B.retailer.token));
      expect(staff.body.error).toBe("Tu plaza está suspendida. Comunícate con el equipo de Loyvanta.");
      const member = await api().get("/wallet").set(bearer(B.member.token));
      expect(member.body.error).not.toBe(staff.body.error);
      // Member sign-in in a suspended plaza says so, before checking credentials: the same
      // answer for an existing account, a wrong password and an unknown e-mail.
      for (const body of [
        { plazaSlug: "plaza-b", email: EMAIL, password: "secret123" },
        { plazaSlug: "plaza-b", email: EMAIL, password: "mala-123" },
        { plazaSlug: " plaza-b ", email: "nadie@test.com", password: "secret123" },
      ]) {
        const res = await api().post("/auth/login").send(body);
        expect(res.status).toBe(403);
        expect(res.body).toEqual(member.body);
      }
      expect((await api().get("/stores?plaza=plaza-b")).status).toBe(400);
      expect((await api().get("/public/plazas")).body.map((p: { slug: string }) => p.slug)).toEqual(["plaza-test"]);
      // Plaza A keeps working.
      expect((await api().get("/wallet").set(bearer(A.member.token))).status).toBe(200);
      expect((await api().get("/admin/metrics").set(bearer(A.admin.token))).status).toBe(200);
    } finally {
      await prisma.plaza.update({ where: { id: B.plazaId }, data: { status: "ACTIVE" } });
    }
    expect((await api().get("/wallet").set(bearer(B.member.token))).status).toBe(200);
  });

  it("una plaza en DRAFT admite a su administración pero no a socios ni comercios", async () => {
    await prisma.plaza.update({ where: { id: B.plazaId }, data: { status: "DRAFT" } });
    try {
      expect((await api().get("/admin/metrics").set(bearer(B.admin.token))).status).toBe(200);
      const member = await api().get("/wallet").set(bearer(B.member.token));
      expect(member.status).toBe(403);
      expect(member.body.code).toBe("PLAZA_INACTIVE");
      expect((await api().get("/retailer/me").set(bearer(B.retailer.token))).body.code).toBe("PLAZA_INACTIVE");
    } finally {
      await prisma.plaza.update({ where: { id: B.plazaId }, data: { status: "ACTIVE" } });
    }
  });
});

describe("límites de intentos por (plaza, correo)", () => {
  afterEach(() => {
    delete process.env.LOGIN_MAX_FAILURES_PER_EMAIL;
    app.set("trust proxy", false);
  });

  it("los fallos con el correo en una plaza no bloquean la misma dirección en otra", async () => {
    resetAuthRateLimits();
    process.env.LOGIN_MAX_FAILURES_PER_EMAIL = "2";
    app.set("trust proxy", 1);
    const tryLogin = (plazaSlug: string, password: string) =>
      api().post("/auth/login").set("X-Forwarded-For", "198.51.100.40").send({ plazaSlug, email: EMAIL, password });
    expect((await tryLogin("plaza-b", "mala")).status).toBe(401);
    expect((await tryLogin("plaza-b", "mala")).status).toBe(401);
    expect((await tryLogin("plaza-b", "secret123")).status).toBe(429);
    expect((await tryLogin(TEST_PLAZA_SLUG, "secret123")).status).toBe(200);
  });
});

describe("defensa en la base", () => {
  it("las llaves foráneas compuestas rechazan filas que mezclan plazas", async () => {
    // A ledger row of A's member at B's store.
    await expect(prisma.pointsTransaction.create({
      data: { plazaId: A.plazaId, userId: A.member.id, storeId: B.store.id, amount: 1, type: "EARN", description: "x" },
    })).rejects.toThrow();
    // A ledger row labelled B for A's member.
    await expect(prisma.pointsTransaction.create({
      data: { plazaId: B.plazaId, userId: A.member.id, amount: 1, type: "EARN", description: "x" },
    })).rejects.toThrow();
    // B's coupon assigned to A's member.
    await expect(prisma.userCoupon.create({ data: { plazaId: A.plazaId, userId: A.member.id, couponId: B.reward.id } })).rejects.toThrow();
    // A promotion of B's store labelled A; an alert reviewed by an admin of another plaza.
    await expect(prisma.promotion.create({
      data: { plazaId: A.plazaId, retailerId: A.retailer.id, storeId: B.store.id, title: "x", description: "x", pointsCost: 1, expiresAt: new Date() },
    })).rejects.toThrow();
    await expect(prisma.fraudAlert.update({ where: { id: B.alert.id }, data: { reviewedById: A.admin.id, reviewedAt: new Date() } })).rejects.toThrow();
    await expect(prisma.fraudAlertEvent.create({ data: { plazaId: B.plazaId, alertId: B.alert.id, adminId: A.admin.id, action: "REVIEWED" } })).rejects.toThrow();
  });

  it("tenantDb agrega la plaza a cada consulta y no deja escribir otra", async () => {
    const dbA = tenantDb(A.plazaId);
    expect(await dbA.user.findUnique({ where: { id: B.member.id } })).toBeNull();
    expect(await dbA.user.count()).toBe(1);
    expect(await dbA.retailer.findUnique({ where: { id: B.retailer.id } })).toBeNull();
    expect(await dbA.plaza.findMany()).toHaveLength(1);
    await expect(dbA.store.update({ where: { id: B.store.id }, data: { active: false } })).rejects.toMatchObject({ code: "P2025" });
    expect((await dbA.store.updateMany({ data: { tagline: "solo A" } })).count).toBe(1);
    await expect(dbA.store.create({ data: { plazaId: B.plazaId, name: "x", category: "x" } })).rejects.toBeInstanceOf(TenantScopeError);
    await expect(dbA.store.update({ where: { id: A.store.id }, data: { plazaId: B.plazaId } })).rejects.toBeInstanceOf(TenantScopeError);
  });

  it("RLS por plaza: pendiente documentado (las políticas siguen siendo USING (true))", () => {
    // docs/adr-multitenant.md explains why RLS per plaza is not enabled with Prisma 5.22 and the
    // session pooler. This test fails if that changes without updating the decision.
    const root = path.resolve(__dirname, "../..");
    const setup = fs.readFileSync(path.join(root, "infra/supabase/dedicated-setup.py"), "utf8");
    expect(setup).toContain("USING (true) WITH CHECK (true)");
    expect(setup).not.toContain("app.plaza_id");
    const adr = fs.readFileSync(path.join(root, "docs/adr-multitenant.md"), "utf8");
    expect(adr).toContain("### RLS por plaza");
    expect(adr).toContain("**Pendiente:**");
  });
});

describe("nada de la plaza B cambió", () => {
  it("B queda igual que antes de todas las pruebas de A", async () => {
    const after = await snapshotB();
    expect(after.user.points).toBe(before.user.points);
    expect(after.store).toEqual(before.store);
    expect(after.coupons).toEqual(before.coupons);
    expect(after.userCoupons).toEqual(before.userCoupons);
    expect(after.promotions).toEqual(before.promotions);
    expect(after.alerts).toEqual(before.alerts);
    expect(after.ledger).toEqual(before.ledger);
    expect(after.admins).toEqual(before.admins);
    expect(after.events).toBe(before.events);
    expect(after.plaza.status).toBe("ACTIVE");
  });
});
