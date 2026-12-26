import crypto from "crypto";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { addMonths, isBusinessBillingOpen, stopRenewals } from "../src/lib/businessBilling";
import { planTotalCents } from "../src/lib/businessPlans";
import { assertProductionEnvironment } from "../src/lib/productionConfig";
import { prisma } from "../src/lib/prisma";
import { runTool } from "../src/assistant/tools";
import { api, bearer, createAdmin, createRetailer, createStore, resetDb, TEST_PLAZA_ID } from "./helpers";

// Valores de prueba: no hay credenciales reales y ninguna petición sale del proceso.
const MP_TOKEN = "TEST-placeholder-token-not-real";
const MP_SECRET = "mp_webhook_secret_test_only_0001";
const DAY = 24 * 60 * 60 * 1000;

// ---- API falsa de Mercado Pago ----
type Preapproval = Record<string, any>;
const mp = { preapprovals: {} as Record<string, Preapproval>, payments: {} as Record<string, any>, refunds: [] as string[], down: false, putDown: false, calls: 0, payment: null as string | null, initPoint: null as string | null, onCreate: null as null | (() => Promise<unknown>) };

async function fakeFetch(input: string | URL | Request, init: RequestInit = {}) {
  const url = new URL(String(input));
  if (url.origin !== "https://api.mercadopago.com") throw new Error(`Petición inesperada a ${url.origin}`);
  mp.calls += 1;
  const json = (status: number, data: unknown) => new Response(JSON.stringify(data), { status });
  if (mp.down) return json(500, {});
  const method = init.method ?? "GET";
  const body = init.body ? JSON.parse(String(init.body)) : undefined;
  const refund = /^\/v1\/payments\/([^/]+)\/refunds$/.exec(url.pathname);
  if (refund) {
    mp.refunds.push(refund[1]);
    for (const p of Object.values(mp.payments)) if (String(p.payment.id) === refund[1]) p.payment.status = "refunded";
    return json(201, { id: 1 });
  }
  if (url.pathname.startsWith("/v1/payments/") && method === "GET") {
    const p = Object.values(mp.payments).find((x) => x.payment.id === url.pathname.split("/").pop());
    return p ? json(200, { status: mp.payment ?? p.payment.status, external_reference: mp.preapprovals[p.preapproval_id].external_reference }) : json(404, {});
  }
  if (url.pathname === "/v1/chargebacks/caso1") return json(200, { payments: ["pay-pre1-1"] });
  const [, resource, id] = url.pathname.split("/");
  if (resource === "preapproval" && method === "POST") {
    const pid = `pre${Object.keys(mp.preapprovals).length + 1}`;
    mp.preapprovals[pid] = {
      ...body, id: pid, summarized: { charged_quantity: 0, last_charged_date: null }, next_payment_date: null,
      init_point: mp.initPoint ?? `https://www.mercadopago.com.mx/subscriptions/checkout?preapproval_id=${pid}`,
    };
    await mp.onCreate?.();
    return json(201, mp.preapprovals[pid]);
  }
  if (resource === "preapproval") {
    const found = mp.preapprovals[id];
    if (!found) return json(404, {});
    if (method === "PUT" && mp.putDown) return json(500, {});
    if (method === "PUT" && found.status === "cancelled") return json(400, {});
    if (method === "PUT") Object.assign(found, body);
    return json(200, found);
  }
  if (id === "search") {
    const all = Object.values(mp.payments).filter((p) => p.preapproval_id === url.searchParams.get("preapproval_id"));
    const offset = Number(url.searchParams.get("offset") ?? 0);
    return json(200, { results: all.slice(offset, offset + Number(url.searchParams.get("limit") ?? 12)), paging: { total: all.length } });
  }
  return mp.payments[id] ? json(200, mp.payments[id]) : json(404, {});
}

/** El primer (o siguiente) cobro queda aprobado en Mercado Pago. */
function charge(pid: string, at = new Date()) {
  const p = mp.preapprovals[pid];
  const count = p.summarized.charged_quantity + 1;
  p.status = "authorized";
  p.summarized = { charged_quantity: count, last_charged_date: at.toISOString() };
  p.next_payment_date = addMonths(at, p.auto_recurring.frequency).toISOString();
  const id = `${pid}-${count}`;
  mp.payments[id] = {
    id, preapproval_id: pid, payment: { id: `pay-${id}`, status: "approved" },
    transaction_amount: p.auto_recurring.transaction_amount, debit_date: at.toISOString(),
  };
  return id;
}

function notify(id: string, type = "subscription_authorized_payment", secret = MP_SECRET) {
  const ts = Math.floor(Date.now() / 1000);
  const requestId = crypto.randomUUID();
  const signed = /^[a-z0-9]+$/i.test(id) ? id.toLowerCase() : id;
  const v1 = crypto.createHmac("sha256", secret).update(`id:${signed};request-id:${requestId};ts:${ts};`).digest("hex");
  return api().post(`/webhooks/mercadopago?data.id=${id}&type=${type}`).set({ "x-signature": `ts=${ts},v1=${v1}`, "x-request-id": requestId }).send({ type, data: { id } });
}

let retailer: string;
let admin: string;
let storeId: string;
const TERMS = { version: "2027-01", url: "https://loyvanta.test/condiciones" };
const choice = { plan: "BASICO", period: "MONTHLY", payerEmail: "pagos@test.com", acceptedTerms: TERMS.version };
const plazaChoice = { ...choice, plan: "PLAZA" };
const get = (token = retailer, base = "/retailer/elite") => api().get(base).set(bearer(token));
const checkout = (body: object = choice, token = retailer, base = "/retailer/elite") => api().post(`${base}/checkout`).set(bearer(token)).send(body);
const cancel = (token = retailer, base = "/retailer/elite") => api().post(`${base}/cancel`).set(bearer(token));
const rows = () => prisma.businessSubscription.findMany({ orderBy: { createdAt: "asc" } });
async function subscribe() {
  expect((await checkout()).status).toBe(200);
  expect((await notify(charge("pre1"))).status).toBe(200);
}

beforeEach(async () => {
  await resetDb();
  Object.assign(mp, { preapprovals: {}, payments: {}, refunds: [], down: false, putDown: false, calls: 0, payment: null, initPoint: null, onCreate: null });
  vi.stubEnv("MERCADOPAGO_ACCESS_TOKEN", MP_TOKEN);
  vi.stubEnv("MERCADOPAGO_WEBHOOK_SECRET", MP_SECRET);
  vi.stubEnv("BUSINESS_BILLING", "on");
  vi.stubEnv("BUSINESS_TERMS_VERSION", TERMS.version);
  vi.stubEnv("BUSINESS_TERMS_URL", TERMS.url);
  vi.stubEnv("ELITE_CHECKOUT_MAX_PER_WINDOW", "50");
  vi.spyOn(globalThis, "fetch").mockImplementation(fakeFetch as typeof fetch);
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
  storeId = (await createStore()).id;
  retailer = await createRetailer(storeId, "local@test.com");
  admin = await createAdmin("plaza@test.com");
});
afterAll(async () => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  await resetDb();
  await prisma.$disconnect();
});

describe("interruptor de cobros", () => {
  it("está apagado si no se pide de forma expresa y con credenciales completas", () => {
    const keys = { MERCADOPAGO_ACCESS_TOKEN: "x", MERCADOPAGO_WEBHOOK_SECRET: "y", BUSINESS_TERMS_VERSION: "1", BUSINESS_TERMS_URL: "https://loyvanta.test/x" };
    expect(isBusinessBillingOpen({})).toBe(false);
    expect(isBusinessBillingOpen(keys)).toBe(false);
    expect(isBusinessBillingOpen({ ...keys, BUSINESS_BILLING: "true" })).toBe(false);
    expect(isBusinessBillingOpen({ BUSINESS_BILLING: "on" })).toBe(false);
    expect(isBusinessBillingOpen({ ...keys, BUSINESS_BILLING: "on", BUSINESS_TERMS_VERSION: "" })).toBe(false);
    expect(isBusinessBillingOpen({ ...keys, BUSINESS_BILLING: "on", BUSINESS_TERMS_URL: "http://loyvanta.test/x" })).toBe(false);
    expect(isBusinessBillingOpen({ ...keys, BUSINESS_BILLING: "on" })).toBe(true);
  });

  it("apagado: muestra los planes pero no contrata ni llama a Mercado Pago", async () => {
    vi.stubEnv("BUSINESS_BILLING", "");
    const res = await get();
    expect(res.body).toMatchObject({ available: false, subscription: null, payerEmail: "local@test.com" });
    expect(res.body.plans.map((p: any) => [p.id, p.monthly.total, p.annual.total])).toEqual([["BASICO", 336.4, 3201.6], ["PRO", 684.4, 6542.4]]);
    const denied = await checkout();
    expect([denied.status, denied.body.code]).toEqual([503, "BUSINESS_BILLING_CLOSED"]);
    expect(await rows()).toHaveLength(0);
    expect(mp.calls).toBe(0);
  });

  it("apagado después de contratar: se puede cancelar y se siguen atendiendo los avisos", async () => {
    await subscribe();
    vi.stubEnv("BUSINESS_BILLING", "off");
    expect((await get()).body.subscription.status).toBe("ACTIVE");
    expect((await cancel()).status).toBe(200);
    expect(mp.preapprovals.pre1.status).toBe("cancelled");
  });

  it("la producción no arranca con un valor desconocido o sin credenciales", () => {
    const base = {
      NODE_ENV: "production", JWT_SECRET: "a".repeat(32), TOTP_ENCRYPTION_KEY: "b".repeat(32), CLIENT_URL: "https://loyvanta.example",
      DATABASE_URL: "postgresql://loyvanta_api:x@db.example/postgres?schema=loyvanta&sslmode=require",
    } as NodeJS.ProcessEnv;
    expect(() => assertProductionEnvironment({ ...base, BUSINESS_BILLING: "yes" })).toThrow(/on or off/);
    expect(() => assertProductionEnvironment({ ...base, BUSINESS_BILLING: "on" })).toThrow(/needs MERCADOPAGO/);
    const mp = { MERCADOPAGO_ACCESS_TOKEN: "x", MERCADOPAGO_WEBHOOK_SECRET: "y".repeat(16), BUSINESS_BILLING: "on", IMAGE_STORAGE: "disabled" };
    expect(() => assertProductionEnvironment({ ...base, ...mp })).toThrow(/published terms/);
  });
});

describe("contratar", () => {
  it("los totales incluyen el IVA", () => {
    expect([planTotalCents("BASICO", "MONTHLY"), planTotalCents("PRO", "MONTHLY"), planTotalCents("PLAZA", "MONTHLY"), planTotalCents("PLAZA", "ANNUAL")])
      .toEqual([33_640, 68_440, 230_840, 2_213_280]);
  });

  it("abre el pago con el monto, el periodo y el correo de quien paga, sin activar nada", async () => {
    const res = await checkout({ ...choice, plan: "PRO", period: "ANNUAL" });
    expect(res.body.url).toMatch(/^https:\/\/www\.mercadopago\.com\.mx\//);
    expect(mp.preapprovals.pre1).toMatchObject({
      status: "pending", payer_email: "pagos@test.com", reason: "Loyvanta Elite, Plan Pro (anual)",
      auto_recurring: { frequency: 12, frequency_type: "months", transaction_amount: 6542.4, currency_id: "MXN" },
    });
    expect(await rows()).toMatchObject([{ plazaId: TEST_PLAZA_ID, storeId, status: "PENDING", amountCents: 654_240 }]);
    // Regresar del pago sin que Mercado Pago lo confirme no activa el plan.
    expect((await get()).body.subscription).toMatchObject({ status: "PENDING", checkoutUrl: res.body.url });
  });

  it("guarda la versión de las condiciones que se aceptó y rechaza otra", async () => {
    expect((await get()).body.terms).toEqual(TERMS);
    expect((await checkout({ ...choice, acceptedTerms: undefined })).status).toBe(400);
    const stale = await checkout({ ...choice, acceptedTerms: "2026-12" });
    expect([stale.status, stale.body.code]).toEqual([409, "TERMS_CHANGED"]);
    expect(await rows()).toHaveLength(0);
    await checkout();
    expect((await rows())[0]).toMatchObject({ termsVersion: TERMS.version, termsAcceptedAt: expect.any(Date) });
  });

  it("cada quien solo puede contratar sus planes y no puede fijar monto, local ni plaza", async () => {
    for (const body of [plazaChoice, { ...choice, storeId: "otro" }, { ...choice, amount: 1 }, { ...choice, period: "WEEKLY" }, { ...choice, payerEmail: "x" }]) {
      expect((await checkout(body)).status).toBe(400);
    }
    expect((await checkout(choice, admin, "/admin/elite")).status).toBe(400);
    expect((await checkout(plazaChoice, admin, "/admin/elite")).status).toBe(200);
    expect(await rows()).toMatchObject([{ plan: "PLAZA", storeId: null }]);
  });

  it("dos peticiones a la vez abren un solo pago", async () => {
    const statuses = (await Promise.all([checkout(), checkout()])).map((r) => r.status).sort();
    expect(statuses[0]).toBe(200);
    expect((await rows()).filter((r) => r.status === "PENDING")).toHaveLength(1);
    expect(Object.values(mp.preapprovals).filter((p) => p.status === "pending")).toHaveLength(1);
  });

  it("elegir de nuevo cancela el pago anterior sin terminar", async () => {
    await checkout();
    expect((await checkout({ ...choice, plan: "PRO" })).status).toBe(200);
    expect([mp.preapprovals.pre1.status, mp.preapprovals.pre2.status]).toEqual(["cancelled", "pending"]);
    expect((await rows()).map((r) => r.status)).toEqual(["CANCELED", "PENDING"]);
  });

  it("si el pago anterior ya se hizo, lo reconoce en lugar de abrir otro", async () => {
    await checkout();
    charge("pre1");
    const res = await checkout();
    expect([res.status, res.body.code]).toEqual([409, "PLAN_ACTIVE"]);
    expect(await rows()).toMatchObject([{ status: "ACTIVE" }]);
  });

  it("no deja una contratación a medias si Mercado Pago falla o devuelve un enlace ajeno", async () => {
    mp.down = true;
    expect((await checkout()).status).toBe(503);
    mp.down = false;
    mp.initPoint = "https://evil.example/pay";
    expect((await checkout()).status).toBe(502);
    expect((await rows()).map((r) => r.status)).toEqual(["CANCELED", "CANCELED"]);
  });
});

describe("cobros y avisos", () => {
  it("activa el plan solo con el cobro aprobado y hasta el fin del periodo", async () => {
    await checkout();
    mp.preapprovals.pre1.status = "authorized";
    await notify("pre1", "subscription_preapproval");
    expect((await rows())[0].status).toBe("PENDING");
    const paid = new Date();
    await notify(charge("pre1", paid));
    const { subscription } = (await get()).body;
    expect(subscription).toMatchObject({ plan: "BASICO", planName: "Plan Básico", total: 336.4, status: "ACTIVE", cancelAtPeriodEnd: false, checkoutUrl: null });
    expect(subscription.currentPeriodEnd).toBe(addMonths(paid, 1).toISOString());
    expect(JSON.stringify(subscription)).not.toContain("pre1\"");
  });

  it("registra cada cobro para facturarlo, y si lo reembolsa queda como devuelto", async () => {
    await subscribe();
    await notify(charge("pre1"));
    expect(await prisma.businessPayment.findMany({ orderBy: { providerPaymentId: "asc" } })).toMatchObject([
      { providerPaymentId: "pay-pre1-1", amountCents: 33640, status: "APPROVED" },
      { providerPaymentId: "pay-pre1-2", amountCents: 33640, status: "APPROVED" },
    ]);
    await checkout(plazaChoice, admin, "/admin/elite");
    mp.preapprovals.pre2.auto_recurring.transaction_amount = 1;
    await notify(charge("pre2"));
    expect(await prisma.businessPayment.findMany({ where: { providerPaymentId: "pay-pre2-1" } })).toMatchObject([{ status: "REFUNDED", amountCents: 100 }]);
  });

  it("un aviso de pago devuelto cambia el cobro registrado", async () => {
    await subscribe();
    mp.payments["pre1-1"].payment.status = "refunded";
    expect((await notify("pay-pre1-1", "payment")).status).toBe(200);
    expect(await prisma.businessPayment.findMany()).toMatchObject([{ status: "REFUNDED" }]);
    expect((await notify("ajeno", "payment")).body).toEqual({ received: true, ignored: true });
  });

  it("un contracargo quita el plan de inmediato y detiene los cobros", async () => {
    for (const [i, topic] of ["payment", "chargebacks", "topic_chargebacks_wh"].entries()) {
      await prisma.businessPayment.deleteMany();
      await prisma.businessSubscription.deleteMany();
      Object.assign(mp, { preapprovals: {}, payments: {} });
      await subscribe();
      mp.payments["pre1-1"].payment.status = "charged_back";
      expect((await notify(i ? "caso1" : "pay-pre1-1", topic)).status, topic).toBe(200);
      expect(mp.preapprovals.pre1.status).toBe("cancelled");
      expect((await rows())[0]).toMatchObject({ status: "CANCELED", cancelAtPeriodEnd: false, nextChargeAt: null, endReason: "CHARGEBACK" });
    }
    expect((await get()).body.subscription).toMatchObject({ status: "CANCELED", endedByChargeback: true });
    // Otro aviso no cambia nada, y se puede contratar de nuevo.
    expect((await notify("pay-pre1-1", "payment")).status).toBe(200);
    expect((await checkout()).status).toBe(200);
  });

  it("también lo quita si ya se había cancelado, y no por una mediación abierta", async () => {
    await subscribe();
    mp.payments["pre1-1"].payment.status = "in_mediation";
    await notify("pay-pre1-1", "payment");
    expect((await rows())[0].status).toBe("ACTIVE");
    await cancel();
    expect((await rows())[0]).toMatchObject({ status: "ACTIVE", cancelAtPeriodEnd: true });
    mp.payments["pre1-1"].payment.status = "charged_back";
    expect((await notify("pay-pre1-1", "payment")).status).toBe(200);
    expect((await rows())[0]).toMatchObject({ status: "CANCELED", endReason: "CHARGEBACK" });
  });

  it("el contracargo vale aunque la búsqueda de cobros vaya atrasada o el cobro no se hubiera registrado", async () => {
    await subscribe();
    await prisma.businessPayment.deleteMany();
    // El cobro todavía no refleja el caso: se pide que el aviso se repita.
    expect((await notify("caso1", "chargebacks")).status).toBe(500);
    expect((await rows())[0].status).toBe("ACTIVE");
    await prisma.businessPayment.deleteMany();
    mp.payment = "charged_back";
    expect((await notify("caso1", "chargebacks")).status).toBe(200);
    expect((await rows())[0]).toMatchObject({ status: "CANCELED", endReason: "CHARGEBACK" });
    expect(await prisma.businessPayment.findMany()).toMatchObject([{ status: "CHARGED_BACK" }]);
    // El caso se resuelve a nuestro favor: el aviso se acepta y el plan no vuelve solo.
    mp.payment = null;
    expect((await notify("caso1", "chargebacks")).status).toBe(200);
    expect((await rows())[0].status).toBe("CANCELED");
  });

  it("un aviso de pago aprobado sin registrar no lo da por cobrado", async () => {
    await subscribe();
    await prisma.businessPayment.deleteMany();
    expect((await notify("pay-pre1-1", "payment")).body).toMatchObject({ ignored: true });
    expect(await prisma.businessPayment.count()).toBe(0);
  });

  it("si Mercado Pago no detiene los cobros, el aviso del contracargo se repite", async () => {
    await subscribe();
    mp.payments["pre1-1"].payment.status = "charged_back";
    mp.putDown = true;
    expect((await notify("pay-pre1-1", "payment")).status).toBe(500);
    expect((await rows())[0].status).toBe("ACTIVE");
    mp.putDown = false;
    // Cancelar encuentra el contracargo.
    expect((await cancel()).status).toBe(200);
    expect((await rows())[0]).toMatchObject({ status: "CANCELED", endReason: "CHARGEBACK" });
  });

  it("rechaza un aviso con firma ajena", async () => {
    await checkout();
    expect((await notify(charge("pre1"), undefined, "otra-clave-secreta")).status).toBe(401);
    expect((await rows())[0].status).toBe("PENDING");
  });

  it("no activa un cobro con otro monto, lo reembolsa y lo cancela", async () => {
    await checkout();
    mp.preapprovals.pre1.auto_recurring.transaction_amount = 1;
    await notify(charge("pre1"));
    expect((await rows())[0]).toMatchObject({ status: "CANCELED", currentPeriodEnd: null });
    expect(mp.refunds).toEqual(["pay-pre1-1"]);
    expect(mp.preapprovals.pre1.status).toBe("cancelled");
  });

  it("reembolsa una sola vez un pago tardío de una contratación ya reemplazada", async () => {
    await checkout();
    await checkout({ ...choice, plan: "PRO" });
    const id = charge("pre1");
    await notify(id);
    await notify("pre1", "subscription_preapproval");
    expect(mp.refunds).toEqual(["pay-pre1-1"]);
    expect(mp.preapprovals.pre1.status).toBe("cancelled");
    expect((await rows())[1].status).toBe("PENDING");
  });

  it("si Mercado Pago falla, el aviso responde 500 para que lo repita", async () => {
    await checkout();
    const id = charge("pre1");
    mp.down = true;
    expect((await notify(id)).status).toBe(500);
    mp.down = false;
    expect((await notify(id)).status).toBe(200);
    expect((await rows())[0].status).toBe("ACTIVE");
  });

  it("sin renovación confirmada queda con pago atrasado y permite volver a contratar", async () => {
    await subscribe();
    const old = new Date(Date.now() - 40 * DAY);
    charge("pre1", old);
    await prisma.businessSubscription.updateMany({ data: { currentPeriodEnd: addMonths(old, 1) } });
    expect((await get()).body.subscription.status).toBe("PAST_DUE");
    expect((await checkout()).status).toBe(200);
    expect(mp.preapprovals.pre1.status).toBe("cancelled");
    expect((await rows()).map((r) => r.status)).toEqual(["CANCELED", "PENDING"]);
  });
});

describe("cancelar", () => {
  it("detiene los cobros y conserva el plan hasta el fin de lo pagado", async () => {
    await subscribe();
    const res = await cancel();
    expect(res.body.subscription).toMatchObject({ status: "ACTIVE", cancelAtPeriodEnd: true });
    expect(mp.preapprovals.pre1.status).toBe("cancelled");
    await notify("pre1", "subscription_preapproval");
    expect((await get()).body.subscription).toMatchObject({ status: "ACTIVE", cancelAtPeriodEnd: true });
    expect((await checkout()).body.code).toBe("PLAN_CANCEL_PENDING");

    await prisma.businessSubscription.updateMany({ data: { currentPeriodEnd: new Date(Date.now() - 1000) } });
    expect((await get()).body.subscription.status).toBe("CANCELED");
    expect((await checkout()).status).toBe(200);
  });

  it("si Mercado Pago no responde, no dice que canceló", async () => {
    await subscribe();
    mp.down = true;
    expect((await cancel()).status).toBe(503);
    expect((await rows())[0]).toMatchObject({ status: "ACTIVE", cancelAtPeriodEnd: false });
  });

  it("reconoce una renovación ya cobrada aunque no llegara su aviso", async () => {
    await subscribe();
    await prisma.businessSubscription.updateMany({ data: { currentPeriodEnd: new Date(Date.now() - 1000) } });
    charge("pre1");
    const { subscription } = (await cancel()).body;
    expect(subscription).toMatchObject({ status: "ACTIVE", cancelAtPeriodEnd: true });
    expect(new Date(subscription.currentPeriodEnd).getTime()).toBeGreaterThan(Date.now() + 27 * DAY);
    expect(mp.preapprovals.pre1.status).toBe("cancelled");
  });

  it("si está en pausa y Mercado Pago no la cierra, reintentar vuelve a cerrarla", async () => {
    await subscribe();
    mp.preapprovals.pre1.status = "paused";
    mp.putDown = true;
    expect((await cancel()).status).toBe(503);
    expect((await rows())[0].cancelAtPeriodEnd).toBe(false);
    mp.putDown = false;
    expect((await cancel()).status).toBe(200);
    expect(mp.preapprovals.pre1.status).toBe("cancelled");
  });

  it("si ya se canceló en Mercado Pago, lo reconoce", async () => {
    await subscribe();
    mp.preapprovals.pre1.status = "cancelled";
    const res = await cancel();
    expect(res.status).toBe(200);
    expect(res.body.subscription).toMatchObject({ status: "ACTIVE", cancelAtPeriodEnd: true });
  });

  it("no entrega un pago cancelado, o de un local desactivado, mientras se abría", async () => {
    for (const interrupt of [
      () => cancel(),
      () => prisma.store.update({ where: { id: storeId }, data: { active: false } }),
    ]) {
      mp.onCreate = interrupt;
      const res = await checkout();
      expect([res.status, res.body.code]).toEqual([409, "CHECKOUT_CANCELED"]);
    }
    expect(Object.values(mp.preapprovals).map((p) => p.status)).toEqual(["cancelled", "cancelled"]);
    expect((await rows()).map((r) => r.status)).toEqual(["CANCELED", "CANCELED"]);
  });

  it("sin plan responde 409", async () => {
    expect((await cancel()).body.code).toBe("NO_SUBSCRIPTION");
  });
});

describe("funciones del Plan Pro", () => {
  const analytics = async () => (await api().get("/retailer/analytics").set(bearer(retailer))).body;
  const limited = { repeatRate: null, repeatCustomers: null, weeklyVisits: null };

  it("con los cobros apagados, todos los locales ven todo", async () => {
    vi.stubEnv("BUSINESS_BILLING", "off");
    expect(await analytics()).toMatchObject({ repeatRate: 0, repeatCustomers: 0 });
    expect((await analytics()).weeklyVisits).toHaveLength(7);
  });

  it("con los cobros abiertos, sin plan o con Plan Básico no se envían", async () => {
    expect(await analytics()).toMatchObject({ ...limited, visits: 0, uniqueCustomers: 0 });
    await subscribe();
    expect(await analytics()).toMatchObject(limited);
  });

  it("Plan Pro las muestra al pagarse, durante la gracia y, si se cancela, hasta el fin de lo pagado", async () => {
    await checkout({ ...choice, plan: "PRO" });
    expect(await analytics()).toMatchObject(limited);
    await notify(charge("pre1"));
    expect((await analytics()).weeklyVisits).toHaveLength(7);

    const endedAgo = (days: number, cancelAtPeriodEnd = false) =>
      prisma.businessSubscription.updateMany({ data: { currentPeriodEnd: new Date(Date.now() - days * DAY), cancelAtPeriodEnd } });
    await endedAgo(1);
    expect((await analytics()).weeklyVisits).toHaveLength(7);
    await endedAgo(4);
    expect(await analytics()).toMatchObject(limited);
    await endedAgo(-1, true);
    expect((await analytics()).weeklyVisits).toHaveLength(7);
    await endedAgo(1, true);
    expect(await analytics()).toMatchObject(limited);
  });

  it("el Asistente tampoco entrega esos datos sin Plan Pro", async () => {
    const { id: actorId } = await prisma.retailer.findFirstOrThrow({ where: { storeId } });
    const ask = async () => JSON.stringify((await runTool({ role: "retailer", actorId, plazaId: TEST_PLAZA_ID }, "get_my_store_performance", { period_days: 30 })).data);
    expect(await ask()).not.toMatch(/repeat|visitsByWeekday/);
    expect(await ask()).toContain("Plan Pro");
    vi.stubEnv("BUSINESS_BILLING", "off");
    expect(await ask()).toMatch(/repeatRatePct.*visitsByWeekday/);
  });
});

describe("separación entre locales y plazas", () => {
  it("nadie ve ni cancela la suscripción de otro", async () => {
    await subscribe();
    const other = await createRetailer((await createStore({ name: "Otro" })).id, "otro@test.com");
    for (const [token, base] of [[other, "/retailer/elite"], [admin, "/admin/elite"]]) {
      expect((await get(token, base)).body.subscription).toBeNull();
      expect((await cancel(token, base)).status).toBe(409);
    }
    expect((await rows())[0]).toMatchObject({ status: "ACTIVE", cancelAtPeriodEnd: false });
  });

  it("la base impide dos suscripciones abiertas y planes cruzados", async () => {
    const data = { plazaId: TEST_PLAZA_ID, storeId, plan: "PRO", period: "MONTHLY", amountCents: 1 };
    await prisma.businessSubscription.create({ data });
    await expect(prisma.businessSubscription.create({ data })).rejects.toThrow();
    await expect(prisma.businessSubscription.create({ data: { ...data, storeId: null } })).rejects.toThrow();
    const plaza = { ...data, storeId: null, plan: "PLAZA" };
    await prisma.businessSubscription.create({ data: plaza });
    await expect(prisma.businessSubscription.create({ data: plaza })).rejects.toThrow();
  });

  it("al desactivar el local se detiene la renovación", async () => {
    await subscribe();
    const res = await api().patch(`/admin/stores/${storeId}`).set(bearer(admin)).send({ active: false });
    expect(res.status).toBe(200);
    expect(res.body.renewalsNotStopped).toBe(0);
    expect(mp.preapprovals.pre1.status).toBe("cancelled");
    expect((await rows())[0]).toMatchObject({ status: "ACTIVE", cancelAtPeriodEnd: true });
  });

  it("si Mercado Pago no responde lo avisa, y repetir la desactivación lo intenta de nuevo", async () => {
    await subscribe();
    const deactivate = () => api().patch(`/admin/stores/${storeId}`).set(bearer(admin)).send({ active: false });
    mp.down = true;
    expect((await deactivate()).body).toMatchObject({ active: false, renewalsNotStopped: 1 });
    mp.down = false;
    expect((await deactivate()).body.renewalsNotStopped).toBe(0);
    expect(mp.preapprovals.pre1.status).toBe("cancelled");
  });

  it("al suspender la plaza se detienen todas; en borrador, solo las de los locales", async () => {
    await subscribe();
    expect((await checkout(plazaChoice, admin, "/admin/elite")).status).toBe(200);
    await notify(charge("pre2"));
    expect(await stopRenewals({ plazaId: TEST_PLAZA_ID, storeId: { not: null } })).toBe(0);
    expect((await rows()).map((r) => r.cancelAtPeriodEnd)).toEqual([true, false]);
    expect(await stopRenewals({ plazaId: TEST_PLAZA_ID })).toBe(0);
    expect((await rows()).map((r) => r.cancelAtPeriodEnd)).toEqual([true, true]);
  });
});
