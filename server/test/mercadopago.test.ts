import crypto from "crypto";
import { afterAll, afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { prisma } from "../src/lib/prisma";
import { isPermanentRefundError, MercadoPagoError, verifyMercadoPagoSignature } from "../src/lib/mercadopago";
import { mercadoPagoPeriodEnd } from "../src/lib/subscriptions";
import { memberBilling } from "../src/lib/memberBilling";
import { api, bearer, createAdmin, createRetailer, createStore, registerUser, resetDb, TEST_PLAZA_SLUG } from "./helpers";

// El cobro a socios está cerrado; aquí se abre para cubrir la integración con Mercado Pago.
memberBilling.open = true;

// Test-only values: no real Mercado Pago or Stripe credentials, and no request leaves the process.
const MP_TOKEN = "TEST-placeholder-token-not-real";
const MP_SECRET = "mp_webhook_secret_test_only_0001";
const STRIPE_WEBHOOK_SECRET = "whsec_test_only_not_a_real_secret";
const DAY = 24 * 60 * 60 * 1000;

// ---- Fake Mercado Pago API, served through a mocked global fetch ----
type Preapproval = Record<string, any>;
const mp = {
  preapprovals: {} as Record<string, Preapproval>,
  payments: {} as Record<string, Record<string, any>>,
  calls: [] as { method: string; path: string; body?: any; headers: Record<string, string> }[],
  failWith: null as number | null,
  counter: 0,
  // When set, the init_point Mercado Pago returns for new preapprovals.
  initPoint: null as string | null,
  refunds: [] as { paymentId: string; key: string }[],
  // Refund requests that answer failRefundStatus (500 by default) before the fake starts accepting them.
  failRefunds: 0,
  failRefundStatus: 500,
  // When true, failing refund requests reject like a network error instead of answering.
  failRefundsNetwork: false,
  // Cancellations (PUT status cancelled) that answer 500 before the fake starts accepting them.
  failCancels: 0,
};

async function fakeFetch(input: string | URL | Request, init: RequestInit = {}) {
  const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
  if (url.origin !== "https://api.mercadopago.com") throw new Error(`Unexpected request to ${url.origin}`);
  const method = (init.method ?? "GET").toUpperCase();
  const headers = Object.fromEntries(Object.entries((init.headers ?? {}) as Record<string, string>).map(([k, v]) => [k.toLowerCase(), v]));
  const body = init.body ? JSON.parse(String(init.body)) : undefined;
  mp.calls.push({ method, path: url.pathname, body, headers });
  const json = (status: number, data: unknown) => new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json" } });
  if (headers.authorization !== `Bearer ${MP_TOKEN}`) return json(401, { message: "unauthorized" });
  if (mp.failWith) return json(mp.failWith, { message: "error" });

  const refund = /^\/v1\/payments\/([^/]+)\/refunds$/.exec(url.pathname);
  if (refund && method === "POST") {
    if (mp.failRefunds > 0) {
      mp.failRefunds -= 1;
      if (mp.failRefundsNetwork) throw new TypeError("fetch failed");
      return json(mp.failRefundStatus, { message: "error" });
    }
    mp.refunds.push({ paymentId: refund[1], key: headers["x-idempotency-key"] });
    // Like Mercado Pago, the refunded charge is no longer reported as approved.
    for (const ap of Object.values(mp.payments)) {
      if (String(ap.payment?.id) === refund[1]) ap.payment.status = "refunded";
    }
    return json(201, { id: 1000 + mp.refunds.length, payment_id: Number(refund[1]), status: "approved" });
  }
  const [, resource, id] = url.pathname.split("/");
  if (resource === "preapproval" && method === "POST" && !id) {
    mp.counter += 1;
    const pid = `2c9380848f${String(mp.counter).padStart(6, "0")}`;
    mp.preapprovals[pid] = {
      id: pid,
      status: "pending",
      external_reference: body.external_reference,
      payer_email: body.payer_email,
      init_point: mp.initPoint ?? `https://www.mercadopago.com.mx/subscriptions/checkout?preapproval_id=${pid}`,
      auto_recurring: body.auto_recurring,
      summarized: { charged_quantity: 0, last_charged_date: null },
      next_payment_date: null,
    };
    return json(201, mp.preapprovals[pid]);
  }
  if (resource === "preapproval" && id) {
    const found = mp.preapprovals[id];
    if (!found) return json(404, { message: "not found" });
    if (method === "PUT" && body?.status === "cancelled" && mp.failCancels > 0) {
      mp.failCancels -= 1;
      return json(500, { message: "error" });
    }
    if (method === "PUT") Object.assign(found, body);
    return json(200, found);
  }
  if (resource === "authorized_payments" && id === "search" && method === "GET") {
    const preapprovalId = url.searchParams.get("preapproval_id");
    return json(200, { results: Object.values(mp.payments).filter((p) => p.preapproval_id === preapprovalId), paging: { total: 0 } });
  }
  if (resource === "authorized_payments" && id) {
    return mp.payments[id] ? json(200, mp.payments[id]) : json(404, { message: "not found" });
  }
  return json(404, { message: "not found" });
}

// Mercado Pago reports the preapproval as authorized and its first charge approved.
function authorize(pid: string, opts: { next?: Date; lastCharged?: Date; charged?: number } = {}) {
  const lastCharged = opts.lastCharged ?? new Date();
  const next = opts.next ?? new Date(lastCharged.getTime() + 30 * DAY);
  Object.assign(mp.preapprovals[pid], {
    status: "authorized",
    next_payment_date: next.toISOString(),
    summarized: { charged_quantity: opts.charged ?? 1, last_charged_date: lastCharged.toISOString() },
  });
}

const mpCalls = (method: string, prefix = "/preapproval") => mp.calls.filter((c) => c.method === method && c.path.startsWith(prefix));

function signedHeaders(dataId: string, opts: { ts?: number; requestId?: string; secret?: string } = {}) {
  const ts = opts.ts ?? Math.floor(Date.now() / 1000);
  const requestId = opts.requestId ?? crypto.randomUUID();
  const id = /^[a-z0-9]+$/i.test(dataId) ? dataId.toLowerCase() : dataId;
  const v1 = crypto.createHmac("sha256", opts.secret ?? MP_SECRET).update(`id:${id};request-id:${requestId};ts:${ts};`).digest("hex");
  return { "x-signature": `ts=${ts},v1=${v1}`, "x-request-id": requestId };
}

function notify(dataId: string, type = "subscription_preapproval", headers: Record<string, string> = signedHeaders(dataId), body?: unknown) {
  return api()
    .post(`/webhooks/mercadopago?data.id=${encodeURIComponent(dataId)}&type=${type}`)
    .set(headers)
    .send(body ?? { action: "updated", type, data: { id: dataId } });
}

// ---- Minimal fake Stripe (only what these cross-provider tests reach) ----
const fakeStripe = vi.hoisted(() => ({
  userId: "",
  subs: {} as Record<string, any>,
  customerSubs: [] as any[],
  sessions: {} as Record<string, any>,
  // What checkout.sessions.list returns (open sessions of the customer).
  openSessions: [] as any[],
  sessionUrl: null as string | null,
  sessionCount: 0,
  calls: [] as { method: string; args: unknown[] }[],
}));
vi.mock("../src/lib/stripe", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/lib/stripe")>();
  const { default: RealStripe } = await import("stripe");
  const rec = (method: string, fn: (...args: any[]) => unknown) => async (...args: unknown[]) => {
    fakeStripe.calls.push({ method, args });
    return fn(...args);
  };
  const missing = () => new RealStripe.errors.StripeInvalidRequestError({ type: "invalid_request_error", message: "No such resource", code: "resource_missing" });
  const client = {
    customers: { create: rec("customers.create", (params: { metadata?: { userId?: string } }) => ({ id: `cus_${params.metadata?.userId ?? "test_1"}` })) },
    checkout: {
      sessions: {
        create: rec("checkout.sessions.create", () => {
          fakeStripe.sessionCount += 1;
          const id = fakeStripe.sessionCount === 1 ? "cs_test_new" : `cs_test_new_${fakeStripe.sessionCount}`;
          const s = { id, url: fakeStripe.sessionUrl ?? `https://checkout.stripe.com/c/pay/${id}`, status: "open", mode: "subscription", metadata: { userId: fakeStripe.userId } };
          fakeStripe.sessions[s.id] = s;
          return s;
        }),
        list: rec("checkout.sessions.list", () => ({ data: fakeStripe.openSessions })),
        retrieve: rec("checkout.sessions.retrieve", (id: string) => {
          if (!fakeStripe.sessions[id]) throw missing();
          return fakeStripe.sessions[id];
        }),
        expire: rec("checkout.sessions.expire", (id: string) => {
          const session = fakeStripe.sessions[id] ?? fakeStripe.openSessions.find((s) => s.id === id);
          session.status = "expired";
          return session;
        }),
      },
    },
    subscriptions: {
      retrieve: rec("subscriptions.retrieve", (id: string) => {
        if (!fakeStripe.subs[id]) throw missing();
        return fakeStripe.subs[id];
      }),
      list: rec("subscriptions.list", () => ({ data: fakeStripe.customerSubs.map((s) => fakeStripe.subs[s.id] ?? s) })),
      update: rec("subscriptions.update", (id: string, params: any) => Object.assign(fakeStripe.subs[id], params)),
      cancel: rec("subscriptions.cancel", (id: string) => {
        if (fakeStripe.subs[id]) fakeStripe.subs[id].status = "canceled";
        return { id, status: "canceled" };
      }),
    },
    invoices: { voidInvoice: rec("invoices.voidInvoice", (id: string) => ({ id, status: "void" })) },
    refunds: { create: rec("refunds.create", () => ({ id: "re_test_1", status: "succeeded" })) },
    webhooks: new RealStripe("sk_test_offline_only").webhooks,
  };
  return { ...actual, getStripe: () => client, isStripeConfigured: () => true };
});
const stripeMethods = () => fakeStripe.calls.map((c) => c.method);
// The Elite price as Stripe reports it on a subscription item or a Checkout line item.
const ELITE_PRICE = { unit_amount: 23084, currency: "mxn", recurring: { interval: "month", interval_count: 1 } };
const stripeSub = (id: string, status: string, extra: Record<string, unknown> = {}) => ({
  id, status, customer: "cus_test_1", created: 1_700_000_000, latest_invoice: null, cancel_at_period_end: false,
  items: { data: [{ current_period_end: Math.floor((Date.now() + 20 * DAY) / 1000), quantity: 1, price: ELITE_PRICE }] }, ...extra,
});

let fetchSpy: ReturnType<typeof vi.spyOn>;
beforeEach(async () => {
  await resetDb();
  mp.preapprovals = {};
  mp.payments = {};
  mp.calls = [];
  mp.failWith = null;
  fakeStripe.subs = {};
  fakeStripe.customerSubs = [];
  fakeStripe.sessions = {};
  fakeStripe.openSessions = [];
  fakeStripe.sessionUrl = null;
  fakeStripe.sessionCount = 0;
  fakeStripe.calls = [];
  mp.initPoint = null;
  mp.refunds = [];
  mp.failRefundsNetwork = false;
  mp.failRefunds = 0;
  mp.failRefundStatus = 500;
  mp.failCancels = 0;
  process.env.MERCADOPAGO_ACCESS_TOKEN = MP_TOKEN;
  process.env.MERCADOPAGO_WEBHOOK_SECRET = MP_SECRET;
  process.env.STRIPE_WEBHOOK_SECRET = STRIPE_WEBHOOK_SECRET;
  fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(fakeFetch as typeof fetch);
});
afterEach(() => {
  vi.useRealTimers();
  fetchSpy.mockRestore();
});
afterAll(async () => {
  delete process.env.MERCADOPAGO_ACCESS_TOKEN;
  delete process.env.MERCADOPAGO_WEBHOOK_SECRET;
  delete process.env.STRIPE_WEBHOOK_SECRET;
  await prisma.$disconnect();
});

async function member(email = "ana@test.com") {
  const m = await registerUser(email);
  fakeStripe.userId = m.userId;
  return m;
}

async function startMp(token: string) {
  const res = await api().post("/member/elite/checkout").set(bearer(token)).send({});
  expect(res.status).toBe(200);
  const row = await prisma.subscription.findFirstOrThrow({ where: { provider: "MERCADOPAGO", status: "PENDING" } });
  return { res, row, pid: row.providerSubscriptionId as string };
}

// A member with an active Mercado Pago subscription paid until `periodEnd`.
async function activeMpMember(periodEnd = new Date(Date.now() + 30 * DAY)) {
  const m = await member();
  const { row, pid } = await startMp(m.token);
  authorize(pid, { next: periodEnd });
  expect((await notify(pid)).status).toBe(200);
  return { ...m, row, pid, periodEnd };
}

async function purchaseAward(userId: string) {
  const user = await prisma.user.findUniqueOrThrow({ where: { id: userId } });
  const store = await createStore({ pointsPerUnit: 1 });
  const retailerToken = await createRetailer(store.id);
  return (amountSpent: number) =>
    api().post("/retailer/points/award").set(bearer(retailerToken)).send({ memberCode: user.memberCode, amountSpent });
}

describe("POST /member/elite/checkout", () => {
  it("uses Mercado Pago by default: a monthly $230.84 MXN (IVA incluido) preapproval tied to our subscription id", async () => {
    const { token, userId } = await member();
    const res = await api().post("/member/elite/checkout").set(bearer(token)).send({});
    expect(res.status).toBe(200);
    const row = await prisma.subscription.findFirstOrThrow({ where: { userId } });
    expect(row).toMatchObject({ provider: "MERCADOPAGO", status: "PENDING", cancelAtPeriodEnd: false });
    const [create] = mpCalls("POST");
    expect(create.body).toEqual({
      reason: "Loyvanta Elite",
      external_reference: row.id,
      payer_email: "ana@test.com",
      back_url: expect.stringMatching(/\/miembro\/dashboard\/elite\?provider=mercadopago$/),
      status: "pending",
      auto_recurring: { frequency: 1, frequency_type: "months", transaction_amount: 230.84, currency_id: "MXN" },
    });
    expect(create.headers["x-idempotency-key"]).toBe(`elite-preapproval:${row.id}`);
    expect(res.body).toEqual({ url: mp.preapprovals[row.providerSubscriptionId as string].init_point, provider: "mercadopago" });
    expect(row.checkoutUrl).toBe(res.body.url);
    // No Elite until Mercado Pago confirms the payment.
    const user = await prisma.user.findUniqueOrThrow({ where: { id: userId } });
    expect(user.subscriptionStatus).toBe("NONE");
  });

  it("uses Stripe when requested and holds the member's slot with a pending Stripe subscription", async () => {
    const { token, userId } = await member();
    const res = await api().post("/member/elite/checkout").set(bearer(token)).send({ provider: "stripe" });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ url: "https://checkout.stripe.com/c/pay/cs_test_new", provider: "stripe" });
    expect(mp.calls).toEqual([]);
    const row = await prisma.subscription.findFirstOrThrow({ where: { userId } });
    expect(row).toMatchObject({ provider: "STRIPE", status: "PENDING", providerCheckoutId: "cs_test_new", checkoutUrl: res.body.url });
  });

  it("rejects an unknown provider or extra fields, and answers 503 when Mercado Pago is not configured", async () => {
    const { token } = await member();
    expect((await api().post("/member/elite/checkout").set(bearer(token)).send({ provider: "paypal" })).status).toBe(400);
    expect((await api().post("/member/elite/checkout").set(bearer(token)).send({ provider: "mercadopago", amount: 1 })).status).toBe(400);
    delete process.env.MERCADOPAGO_ACCESS_TOKEN;
    const res = await api().post("/member/elite/checkout").set(bearer(token)).send({});
    expect(res.status).toBe(503);
    expect(res.body.code).toBe("PROVIDER_NOT_CONFIGURED");
    expect(await prisma.subscription.count()).toBe(0);
  });

  it("is only for members (retailer and admin tokens are refused everywhere)", async () => {
    const store = await createStore();
    for (const token of [await createRetailer(store.id), await createAdmin()]) {
      expect((await api().get("/member/elite").set(bearer(token))).status).toBe(403);
      expect((await api().post("/member/elite/checkout").set(bearer(token)).send({})).status).toBe(403);
      expect((await api().post("/member/elite/cancel").set(bearer(token))).status).toBe(403);
      expect((await api().post("/member/elite/resume").set(bearer(token))).status).toBe(403);
    }
    expect((await api().get("/member/elite")).status).toBe(401);
    expect(mp.calls).toEqual([]);
  });

  it("refuses a second checkout while a recent one is pending, pointing to the same payment link", async () => {
    const { token } = await member();
    const first = await startMp(token);
    for (const provider of ["mercadopago", "stripe"]) {
      const res = await api().post("/member/elite/checkout").set(bearer(token)).send({ provider });
      expect(res.status).toBe(409);
      expect(res.body).toMatchObject({ code: "ELITE_CHECKOUT_PENDING", provider: "MERCADOPAGO", checkoutUrl: first.res.body.url });
    }
    expect(mpCalls("POST")).toHaveLength(1);
    expect(stripeMethods()).not.toContain("checkout.sessions.create");
  });

  it("cancels an abandoned checkout (older than an hour) in Mercado Pago before opening a new one", async () => {
    const { token } = await member();
    const first = await startMp(token);
    await prisma.subscription.update({ where: { id: first.row.id }, data: { createdAt: new Date(Date.now() - 2 * 60 * 60 * 1000) } });
    const res = await api().post("/member/elite/checkout").set(bearer(token)).send({});
    expect(res.status).toBe(200);
    expect(mp.preapprovals[first.pid].status).toBe("cancelled");
    expect((await prisma.subscription.findUniqueOrThrow({ where: { id: first.row.id } })).status).toBe("CANCELED");
    expect(await prisma.subscription.count({ where: { status: "PENDING" } })).toBe(1);
  });

  it("does not replace an abandoned checkout that Mercado Pago reports as paid: it activates it instead", async () => {
    const { token, userId } = await member();
    const first = await startMp(token);
    await prisma.subscription.update({ where: { id: first.row.id }, data: { createdAt: new Date(Date.now() - 2 * 60 * 60 * 1000) } });
    authorize(first.pid);
    const res = await api().post("/member/elite/checkout").set(bearer(token)).send({});
    expect(res.status).toBe(409);
    expect(res.body.code).toBe("ELITE_ACTIVE");
    expect(mpCalls("POST")).toHaveLength(1);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: userId } })).subscriptionStatus).toBe("ACTIVE");
  });

  it("refuses any checkout while a Mercado Pago subscription is active", async () => {
    const { token } = await activeMpMember();
    for (const provider of ["mercadopago", "stripe"]) {
      const res = await api().post("/member/elite/checkout").set(bearer(token)).send({ provider });
      expect(res.status).toBe(409);
      expect(res.body.code).toBe("ELITE_ACTIVE");
    }
    expect((await api().post("/subscription/checkout").set(bearer(token))).status).toBe(409);
    expect(mpCalls("POST")).toHaveLength(1);
    expect(stripeMethods()).not.toContain("checkout.sessions.create");
  });

  it("concurrent checkouts of one member open exactly one subscription, across providers", async () => {
    // Above the per-member checkout rate limit, tested on its own below.
    process.env.ELITE_CHECKOUT_MAX_PER_WINDOW = "100";
    onTestFinished(() => { delete process.env.ELITE_CHECKOUT_MAX_PER_WINDOW; });
    // Repeated with fresh members: races only show up in some interleavings.
    for (let round = 0; round < 6; round += 1) {
      const { token, userId } = await member(`ana${round}@test.com`);
      const before = mpCalls("POST").length;
      const results = await Promise.all(
        ["mercadopago", "stripe", "mercadopago", "stripe", "mercadopago", "stripe"].map((provider) =>
          api().post("/member/elite/checkout").set(bearer(token)).send({ provider })
        )
      );
      const ok = results.filter((r) => r.status === 200);
      expect(ok.length).toBeGreaterThanOrEqual(1);
      // Never a payment link from both providers; Stripe may return its single open session twice.
      expect(new Set(ok.map((r) => r.body.provider)).size).toBe(1);
      for (const r of results.filter((x) => x.status !== 200)) expect(r.status).toBe(409);
      const open = await prisma.subscription.findMany({ where: { userId, status: { in: ["PENDING", "ACTIVE"] } } });
      expect(open).toHaveLength(1);
      expect(open[0].provider).toBe(ok[0].body.provider === "stripe" ? "STRIPE" : "MERCADOPAGO");
      if (ok[0].body.provider === "mercadopago") expect(ok).toHaveLength(1);
      expect(mpCalls("POST").length - before).toBeLessThanOrEqual(1);
    }
  });

  it("the database itself refuses a second open subscription for the same member", async () => {
    const { userId } = await member();
    await prisma.subscription.create({ data: { userId, provider: "STRIPE", status: "ACTIVE", providerSubscriptionId: "sub_x" } });
    await expect(prisma.subscription.create({ data: { userId, provider: "MERCADOPAGO", status: "PENDING" } })).rejects.toMatchObject({ code: "P2002" });
    // Closed ones do not count.
    await prisma.subscription.create({ data: { userId, provider: "MERCADOPAGO", status: "CANCELED" } });
    await expect(prisma.$executeRawUnsafe(`UPDATE "Subscription" SET status = 'DONE' WHERE "userId" = '${userId}'`)).rejects.toThrow();
  });

  it("frees the slot and answers 503 when Mercado Pago fails", async () => {
    const { token } = await member();
    mp.failWith = 500;
    const res = await api().post("/member/elite/checkout").set(bearer(token)).send({});
    expect(res.status).toBe(503);
    expect(res.body.code).toBe("MERCADOPAGO_UNAVAILABLE");
    expect(JSON.stringify(res.body)).not.toContain(MP_TOKEN);
    mp.failWith = null;
    expect((await api().post("/member/elite/checkout").set(bearer(token)).send({})).status).toBe(200);
  });
});

describe("POST /webhooks/mercadopago", () => {
  it("activates Elite from the preapproval re-read from Mercado Pago, with the paid-through date", async () => {
    const { token, userId } = await member();
    const { row, pid } = await startMp(token);
    const next = new Date(Date.now() + 30 * DAY);
    authorize(pid, { next });
    const res = await notify(pid);
    expect(res.status).toBe(200);
    expect(mpCalls("GET").map((c) => c.path)).toContain(`/preapproval/${pid}`);
    expect(await prisma.subscription.findUniqueOrThrow({ where: { id: row.id } })).toMatchObject({ status: "ACTIVE", cancelAtPeriodEnd: false });
    const user = await prisma.user.findUniqueOrThrow({ where: { id: userId } });
    expect(user).toMatchObject({ subscriptionStatus: "ACTIVE", subscriptionCancelAtPeriodEnd: false });
    expect(user.subscriptionRenewsAt?.toISOString()).toBe(next.toISOString());

    const status = await api().get("/member/elite").set(bearer(token));
    expect(status.body).toMatchObject({ isElite: true, provider: "mercadopago", cancelAtPeriodEnd: false, canResume: false, priceMxn: 230.84, priceBaseMxn: 199, ivaRate: 0.16, defaultProvider: "mercadopago" });
  });

  it("rejects missing, forged, stale and future signatures without reading Mercado Pago or changing anything", async () => {
    const { token, userId } = await member();
    const { pid } = await startMp(token);
    authorize(pid);
    mp.calls = [];
    const now = Math.floor(Date.now() / 1000);
    const cases: Record<string, string>[] = [
      {},
      { "x-request-id": "req-1" },
      signedHeaders(pid, { secret: "attacker-secret-000000000000" }),
      signedHeaders(pid, { ts: now - 6 * 60 }),
      signedHeaders(pid, { ts: now + 6 * 60 }),
      { ...signedHeaders(pid), "x-request-id": "another-request" },
      { "x-signature": "ts=abc,v1=zz", "x-request-id": "req-1" },
    ];
    for (const headers of cases) expect((await notify(pid, "subscription_preapproval", headers)).status).toBe(401);
    // A valid signature for another id does not cover this one.
    expect((await notify(pid, "subscription_preapproval", signedHeaders("2c9380848f999999"))).status).toBe(401);
    expect(mp.calls).toEqual([]);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: userId } })).subscriptionStatus).toBe("NONE");
  });

  it("refuses a body whose data.id differs from the signed query id", async () => {
    const { token } = await member();
    const { pid } = await startMp(token);
    const res = await notify(pid, "subscription_preapproval", signedHeaders(pid), { type: "subscription_preapproval", data: { id: "other" } });
    expect(res.status).toBe(400);
  });

  it("does not trust the payload: a signed event claiming payment changes nothing while Mercado Pago says pending", async () => {
    const { token, userId } = await member();
    const { pid } = await startMp(token);
    const res = await notify(pid, "subscription_preapproval", signedHeaders(pid), {
      type: "subscription_preapproval", data: { id: pid, status: "authorized" }, status: "authorized", summarized: { charged_quantity: 5 },
    });
    expect(res.status).toBe(200);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: userId } })).subscriptionStatus).toBe("NONE");
    expect((await prisma.subscription.findFirstOrThrow({ where: { userId } })).status).toBe("PENDING");
  });

  it("an authorized preapproval whose first charge is not approved yet does not grant Elite", async () => {
    const { token, userId } = await member();
    const { pid } = await startMp(token);
    authorize(pid, { charged: 0 });
    expect((await notify(pid)).status).toBe(200);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: userId } })).subscriptionStatus).toBe("NONE");
  });

  it("an approved authorized payment (re-read from Mercado Pago) activates the subscription", async () => {
    const { token, userId } = await member();
    const { pid } = await startMp(token);
    authorize(pid, { charged: 0 });
    // A rejected payment does not.
    mp.payments["7000"] = { id: 7000, preapproval_id: pid, status: "recycling", payment: { id: 98, status: "rejected" } };
    expect((await notify("7000", "subscription_authorized_payment")).status).toBe(200);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: userId } })).subscriptionStatus).toBe("NONE");

    mp.payments["7001"] = { id: 7001, preapproval_id: pid, status: "processed", payment: { id: 99, status: "approved" } };
    expect((await notify("7001", "subscription_authorized_payment")).status).toBe(200);
    expect(mpCalls("GET", "/authorized_payments").map((c) => c.path)).toEqual(["/authorized_payments/7000", "/authorized_payments/7001"]);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: userId } })).subscriptionStatus).toBe("ACTIVE");
  });

  it("ignores signed events for unknown ids, preapprovals that are not ours and unhandled types", async () => {
    const { token, userId } = await member();
    const { row, pid } = await startMp(token);
    expect((await notify("2c9380848f000999")).body).toMatchObject({ received: true, ignored: true });
    expect((await notify("123", "payment")).body).toMatchObject({ received: true, ignored: true });
    expect((await notify("8001", "subscription_authorized_payment")).body).toMatchObject({ received: true, ignored: true });

    authorize(pid);
    mp.preapprovals[pid].external_reference = "someone-else";
    expect((await notify(pid)).body).toMatchObject({ ignored: true });
    // Not ours: never canceled nor refunded from here.
    expect(mpCalls("PUT")).toEqual([]);
    expect(mp.refunds).toEqual([]);
    expect((await prisma.subscription.findUniqueOrThrow({ where: { id: row.id } })).status).toBe("PENDING");
    expect((await prisma.user.findUniqueOrThrow({ where: { id: userId } })).subscriptionStatus).toBe("NONE");
  });

  it("answers 500 (so Mercado Pago retries) when Mercado Pago cannot be read, and 503 without a secret", async () => {
    const { token, userId } = await member();
    const { pid } = await startMp(token);
    mp.failWith = 502;
    expect((await notify(pid)).status).toBe(500);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: userId } })).subscriptionStatus).toBe("NONE");
    mp.failWith = null;
    delete process.env.MERCADOPAGO_WEBHOOK_SECRET;
    expect((await notify(pid)).status).toBe(503);
  });

  it("a replayed notification is harmless inside the window and refused after it", async () => {
    const { token, userId } = await member();
    const { pid } = await startMp(token);
    authorize(pid);
    const headers = signedHeaders(pid);
    expect((await notify(pid, "subscription_preapproval", headers)).status).toBe(200);
    const before = await prisma.subscription.findFirstOrThrow({ where: { userId } });
    expect((await notify(pid, "subscription_preapproval", headers)).status).toBe(200);
    const after = await prisma.subscription.findFirstOrThrow({ where: { userId } });
    expect({ ...after, updatedAt: null }).toEqual({ ...before, updatedAt: null });

    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.now() + 6 * 60 * 1000);
    expect((await notify(pid, "subscription_preapproval", headers)).status).toBe(401);
  });

  it("duplicate concurrent deliveries leave one consistent active subscription", async () => {
    const { token, userId } = await member();
    const { pid } = await startMp(token);
    authorize(pid);
    const headers = signedHeaders(pid);
    const results = await Promise.all(Array.from({ length: 6 }, () => notify(pid, "subscription_preapproval", headers)));
    expect(results.map((r) => r.status)).toEqual([200, 200, 200, 200, 200, 200]);
    const rows = await prisma.subscription.findMany({ where: { userId } });
    expect(rows).toHaveLength(1);
    expect(rows[0].status).toBe("ACTIVE");
    expect((await prisma.user.findUniqueOrThrow({ where: { id: userId } })).subscriptionStatus).toBe("ACTIVE");
  });

  it("never moves the paid-through date back, and caps it at a month after the last approved charge", async () => {
    const { pid, row, periodEnd } = await activeMpMember();
    authorize(pid, { next: new Date(Date.now() + 2 * DAY), lastCharged: new Date(Date.now() - 27 * DAY) });
    await notify(pid);
    expect((await prisma.subscription.findUniqueOrThrow({ where: { id: row.id } })).currentPeriodEnd?.toISOString()).toBe(periodEnd.toISOString());

    // A next charge date far in the future does not extend Elite beyond the paid month (+3 days).
    const lastCharged = new Date();
    authorize(pid, { next: new Date(Date.now() + 365 * DAY), lastCharged });
    await notify(pid);
    const end = (await prisma.subscription.findUniqueOrThrow({ where: { id: row.id } })).currentPeriodEnd as Date;
    expect(end.getTime()).toBeLessThan(lastCharged.getTime() + 35 * DAY);
  });
});

describe("Mercado Pago cancellation takes effect at the end of the paid period", () => {
  it("stops charges in Mercado Pago now, keeps Elite and the 2x until the period ends, then revokes it", async () => {
    const { token, userId, pid, periodEnd } = await activeMpMember(new Date(Date.now() + 10 * DAY));
    const award = await purchaseAward(userId);

    const res = await api().post("/member/elite/cancel").set(bearer(token));
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: "ACTIVE", cancelAtPeriodEnd: true, activeUntil: periodEnd.toISOString() });
    expect(mp.preapprovals[pid].status).toBe("cancelled");
    expect(mpCalls("PUT").map((c) => c.body)).toEqual([{ status: "cancelled" }]);

    const status = await api().get("/member/elite").set(bearer(token));
    expect(status.body).toMatchObject({ isElite: true, cancelAtPeriodEnd: true, canResume: false, renewsAt: periodEnd.toISOString() });
    expect((await award(100)).body).toMatchObject({ pointsEarned: 200 });

    // Mercado Pago's own "cancelled" notification does not end Elite early.
    expect((await notify(pid)).status).toBe(200);
    expect((await api().get("/member/elite").set(bearer(token))).body.isElite).toBe(true);

    // Idempotent: no second cancel in Mercado Pago.
    expect((await api().post("/member/elite/cancel").set(bearer(token))).body).toMatchObject({ cancelAtPeriodEnd: true });
    expect(mpCalls("PUT")).toHaveLength(1);

    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(periodEnd.getTime() + 1000);
    expect((await award(100)).body).toMatchObject({ pointsEarned: 100 });
    const after = await api().get("/member/elite").set(bearer(token));
    expect(after.body).toMatchObject({ isElite: false, status: "CANCELED", cancelAtPeriodEnd: false });
    expect(await prisma.subscription.count({ where: { userId, status: { in: ["PENDING", "ACTIVE"] } } })).toBe(0);
    // And the member can subscribe again.
    expect((await api().post("/member/elite/checkout").set(bearer(token)).send({})).status).toBe(200);
  });

  it("refuses a new checkout and resume during the remaining paid period", async () => {
    const { token } = await activeMpMember();
    await api().post("/member/elite/cancel").set(bearer(token)).expect(200);
    const checkout = await api().post("/member/elite/checkout").set(bearer(token)).send({});
    expect(checkout.status).toBe(409);
    expect(checkout.body.code).toBe("ELITE_CANCEL_PENDING");
    const resume = await api().post("/member/elite/resume").set(bearer(token));
    expect(resume.status).toBe(409);
    expect(resume.body.code).toBe("RESUME_NOT_SUPPORTED");
  });

  it("a cancellation made in Mercado Pago (not in Loyvanta) also keeps Elite until the paid period ends", async () => {
    const { token, userId, pid, periodEnd } = await activeMpMember();
    mp.preapprovals[pid].status = "cancelled";
    mp.preapprovals[pid].next_payment_date = null;
    expect((await notify(pid)).status).toBe(200);
    const user = await prisma.user.findUniqueOrThrow({ where: { id: userId } });
    expect(user).toMatchObject({ subscriptionStatus: "ACTIVE", subscriptionCancelAtPeriodEnd: true });
    expect(user.subscriptionRenewsAt?.toISOString()).toBe(periodEnd.toISOString());
    expect((await api().get("/member/elite").set(bearer(token))).body).toMatchObject({ isElite: true, cancelAtPeriodEnd: true });
  });

  it("canceling a pending checkout closes it in Mercado Pago", async () => {
    const { token } = await member();
    const { row, pid } = await startMp(token);
    const res = await api().post("/member/elite/cancel").set(bearer(token));
    expect(res.body).toEqual({ status: "CANCELED", cancelAtPeriodEnd: false, activeUntil: null });
    expect(mp.preapprovals[pid].status).toBe("cancelled");
    expect((await prisma.subscription.findUniqueOrThrow({ where: { id: row.id } })).status).toBe("CANCELED");
  });

  it("answers 503 and changes nothing when Mercado Pago cannot be reached", async () => {
    const { token, userId } = await activeMpMember();
    mp.failWith = 500;
    const res = await api().post("/member/elite/cancel").set(bearer(token));
    expect(res.status).toBe(503);
    const user = await prisma.user.findUniqueOrThrow({ where: { id: userId } });
    expect(user.subscriptionCancelAtPeriodEnd).toBe(false);
  });

  it("a member whose payments lapsed (past due) loses Elite and can start again; the old one is canceled", async () => {
    const { token, userId, pid } = await activeMpMember(new Date(Date.now() + 1 * DAY));
    vi.useFakeTimers({ toFake: ["Date"] });
    // Past the paid-through date and its 3-day grace for the renewal charge.
    vi.setSystemTime(Date.now() + 5 * DAY);
    // Mercado Pago keeps retrying a failed charge: no new approved charge, period over.
    expect((await api().get("/member/elite").set(bearer(token))).body).toMatchObject({ isElite: false, status: "PAST_DUE" });
    const res = await api().post("/member/elite/checkout").set(bearer(token)).send({});
    expect(res.status).toBe(200);
    expect(mp.preapprovals[pid].status).toBe("cancelled");
    expect(await prisma.subscription.count({ where: { userId, status: { in: ["PENDING", "ACTIVE"] } } })).toBe(1);
  });
});

describe("one subscription across Stripe and Mercado Pago", () => {
  const sendStripe = (event: object) => {
    const payload = JSON.stringify(event);
    const signer = new (require("stripe"))("sk_test_offline_only");
    const signature = signer.webhooks.generateTestHeaderString({ payload, secret: STRIPE_WEBHOOK_SECRET });
    return api().post("/subscription/webhook").set("Content-Type", "application/json").set("Stripe-Signature", signature).send(payload);
  };

  it("a Stripe payment completed while Mercado Pago is open is refunded and canceled; the member stays on Mercado Pago", async () => {
    const { userId } = await activeMpMember();
    fakeStripe.subs.sub_dup = stripeSub("sub_dup", "active", {
      latest_invoice: { id: "in_dup", status: "paid", payments: { data: [{ status: "paid", payment: { payment_intent: "pi_dup" } }] } },
    });
    const res = await sendStripe({ type: "checkout.session.completed", data: { object: { metadata: { userId }, subscription: "sub_dup" } } });
    expect(res.status).toBe(200);
    expect(stripeMethods()).toEqual(expect.arrayContaining(["refunds.create", "subscriptions.cancel"]));
    const user = await prisma.user.findUniqueOrThrow({ where: { id: userId } });
    expect(user.stripeSubscriptionId).toBeNull();
    expect(await prisma.subscription.count({ where: { userId, provider: "STRIPE" } })).toBe(0);
  });

  it("a Mercado Pago checkout is refused while Stripe bills a live subscription (legacy data, no Subscription row yet)", async () => {
    const { token, userId } = await member();
    await prisma.user.update({ where: { id: userId }, data: { stripeCustomerId: "cus_test_1", stripeSubscriptionId: "sub_live", subscriptionStatus: "ACTIVE" } });
    fakeStripe.subs.sub_live = stripeSub("sub_live", "active");
    const res = await api().post("/member/elite/checkout").set(bearer(token)).send({});
    expect(res.status).toBe(409);
    expect(res.body.code).toBe("ELITE_ACTIVE");
    expect(mp.calls).toEqual([]);
    expect(await prisma.subscription.findFirstOrThrow({ where: { userId } })).toMatchObject({ provider: "STRIPE", providerSubscriptionId: "sub_live", status: "ACTIVE" });
  });

  it("switches from a canceled Stripe subscription to Mercado Pago; late Stripe events no longer touch the member", async () => {
    const { token, userId } = await member();
    await prisma.user.update({ where: { id: userId }, data: { stripeCustomerId: "cus_test_1", stripeSubscriptionId: "sub_old", subscriptionStatus: "CANCELED" } });
    fakeStripe.subs.sub_old = stripeSub("sub_old", "canceled");
    fakeStripe.customerSubs = [fakeStripe.subs.sub_old];
    const { pid } = await startMp(token);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: userId } })).stripeSubscriptionId).toBeNull();
    authorize(pid);
    await notify(pid);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: userId } })).subscriptionStatus).toBe("ACTIVE");

    const late = await sendStripe({ type: "customer.subscription.deleted", data: { object: { id: "sub_old" } } });
    expect(late.status).toBe(200);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: userId } })).subscriptionStatus).toBe("ACTIVE");
  });

  it("a past_due Stripe subscription is canceled before the Mercado Pago checkout so it stops retrying", async () => {
    const { token, userId } = await member();
    await prisma.user.update({ where: { id: userId }, data: { stripeCustomerId: "cus_test_1", stripeSubscriptionId: "sub_pd", subscriptionStatus: "PAST_DUE" } });
    fakeStripe.subs.sub_pd = stripeSub("sub_pd", "past_due");
    const res = await api().post("/member/elite/checkout").set(bearer(token)).send({});
    expect(res.status).toBe(200);
    expect(fakeStripe.subs.sub_pd.status).toBe("canceled");
  });

  it("an abandoned Stripe checkout has its session expired before switching to Mercado Pago", async () => {
    const { token, userId } = await member();
    await api().post("/member/elite/checkout").set(bearer(token)).send({ provider: "stripe" }).expect(200);
    const fresh = await api().post("/member/elite/checkout").set(bearer(token)).send({});
    expect(fresh.status).toBe(409);
    expect(fresh.body).toMatchObject({ code: "ELITE_CHECKOUT_PENDING", provider: "STRIPE" });
    await prisma.subscription.updateMany({ where: { userId }, data: { createdAt: new Date(Date.now() - 2 * 60 * 60 * 1000) } });
    const res = await api().post("/member/elite/checkout").set(bearer(token)).send({});
    expect(res.status).toBe(200);
    expect(fakeStripe.sessions.cs_test_new.status).toBe("expired");
  });

  it("Stripe Elite activation is mirrored into the Subscription table and canceled through /member/elite", async () => {
    const { token, userId } = await member();
    await api().post("/member/elite/checkout").set(bearer(token)).send({ provider: "stripe" }).expect(200);
    fakeStripe.subs.sub_new = stripeSub("sub_new", "active");
    fakeStripe.customerSubs = [fakeStripe.subs.sub_new];
    await sendStripe({ type: "checkout.session.completed", data: { object: { metadata: { userId }, subscription: "sub_new" } } }).expect(200);
    expect(await prisma.subscription.findFirstOrThrow({ where: { userId } })).toMatchObject({ provider: "STRIPE", providerSubscriptionId: "sub_new", status: "ACTIVE" });

    const res = await api().post("/member/elite/cancel").set(bearer(token));
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ status: "ACTIVE", cancelAtPeriodEnd: true });
    expect(await prisma.subscription.findFirstOrThrow({ where: { userId } })).toMatchObject({ cancelAtPeriodEnd: true, status: "ACTIVE" });
    const status = await api().get("/member/elite").set(bearer(token));
    expect(status.body).toMatchObject({ provider: "stripe", canResume: true, isElite: true });
    expect(mp.calls).toEqual([]);
  });
});

describe("verifyMercadoPagoSignature", () => {
  it("accepts millisecond timestamps and lower-cases alphanumeric ids, as Mercado Pago signs them", () => {
    const now = Date.now();
    const ts = String(now);
    const v1 = crypto.createHmac("sha256", MP_SECRET).update(`id:abc123;request-id:r1;ts:${ts};`).digest("hex");
    expect(verifyMercadoPagoSignature({ signature: `ts=${ts},v1=${v1}`, requestId: "r1", dataId: "ABC123", secret: MP_SECRET, now })).toEqual({ ok: true });
    expect(verifyMercadoPagoSignature({ signature: `ts=${ts},v1=${v1.toUpperCase()}`, requestId: "r1", dataId: "abc123", secret: MP_SECRET, now })).toEqual({ ok: true });
    expect(verifyMercadoPagoSignature({ signature: `ts=${ts},v1=${v1}`, requestId: "r1", dataId: "abc124", secret: MP_SECRET, now })).toEqual({ ok: false, reason: "mismatch" });
  });
});

// ---- Round 3 regressions ----
const sendStripeEvent = (event: object) => {
  const payload = JSON.stringify(event);
  const signer = new (require("stripe"))("sk_test_offline_only");
  const signature = signer.webhooks.generateTestHeaderString({ payload, secret: STRIPE_WEBHOOK_SECRET });
  return api().post("/subscription/webhook").set("Content-Type", "application/json").set("Stripe-Signature", signature).send(payload);
};

// A member that paid Elite with Stripe (sub_old, now canceled) and switched to Mercado Pago.
async function switchedToMercadoPago() {
  const m = await member();
  await prisma.user.update({ where: { id: m.userId }, data: { stripeCustomerId: "cus_test_1", stripeSubscriptionId: "sub_old", subscriptionStatus: "CANCELED" } });
  fakeStripe.subs.sub_old = stripeSub("sub_old", "canceled");
  fakeStripe.customerSubs = [fakeStripe.subs.sub_old];
  const { pid, row } = await startMp(m.token);
  authorize(pid);
  expect((await notify(pid)).status).toBe(200);
  const user = await prisma.user.findUniqueOrThrow({ where: { id: m.userId } });
  expect(user).toMatchObject({ subscriptionStatus: "ACTIVE", stripeSubscriptionId: null });
  return { ...m, pid, row };
}

async function expectStillMercadoPagoElite(userId: string, token: string) {
  const user = await prisma.user.findUniqueOrThrow({ where: { id: userId } });
  expect(user).toMatchObject({ subscriptionStatus: "ACTIVE", subscriptionCancelAtPeriodEnd: false, stripeSubscriptionId: null });
  expect((await api().get("/member/elite").set(bearer(token))).body).toMatchObject({ isElite: true, provider: "mercadopago" });
  const award = await purchaseAward(userId);
  expect((await award(100)).body).toMatchObject({ pointsEarned: 200 });
}

describe("late Stripe events never take Elite away from a member paying with Mercado Pago", () => {
  it("a late checkout.session.completed for the old Stripe subscription keeps Elite and the 2x", async () => {
    const { userId, token } = await switchedToMercadoPago();
    const res = await sendStripeEvent({ type: "checkout.session.completed", data: { object: { metadata: { userId }, subscription: "sub_old" } } });
    expect(res.status).toBe(200);
    await expectStillMercadoPagoElite(userId, token);
    expect(await prisma.subscription.count({ where: { userId, provider: "STRIPE", status: { in: ["PENDING", "ACTIVE"] } } })).toBe(0);
  });

  it("/member/elite/confirm with the old Stripe session keeps Elite and the 2x", async () => {
    const { userId, token } = await switchedToMercadoPago();
    fakeStripe.sessions.cs_old = { id: "cs_old", payment_status: "paid", subscription: "sub_old", status: "complete", metadata: { userId } };
    const res = await api().get("/member/elite/confirm?session_id=cs_old").set(bearer(token));
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: "ACTIVE", isElite: true });
    await expectStillMercadoPagoElite(userId, token);
  });

  it("a Stripe update for a subscription still stored on the member is ignored while Mercado Pago is open", async () => {
    const { userId, token } = await switchedToMercadoPago();
    // Legacy data: the old Stripe subscription id was never detached.
    await prisma.user.update({ where: { id: userId }, data: { stripeSubscriptionId: "sub_old" } });
    expect((await sendStripeEvent({ type: "customer.subscription.deleted", data: { object: { id: "sub_old" } } })).status).toBe(200);
    const user = await prisma.user.findUniqueOrThrow({ where: { id: userId } });
    expect(user.subscriptionStatus).toBe("ACTIVE");
    expect((await api().get("/member/elite").set(bearer(token))).body).toMatchObject({ isElite: true });
  });
});

describe("abandoned or replaced checkouts never lock the member", () => {
  it("GET /member/elite no longer offers a pending checkout older than an hour (Mercado Pago and Stripe)", async () => {
    for (const provider of ["mercadopago", "stripe"]) {
      await resetDb();
      const { token, userId } = await member(`${provider}@test.com`);
      await api().post("/member/elite/checkout").set(bearer(token)).send({ provider }).expect(200);
      const fresh = await api().get("/member/elite").set(bearer(token));
      expect(fresh.body.pendingCheckout).toMatchObject({ provider });
      await prisma.subscription.updateMany({ where: { userId }, data: { createdAt: new Date(Date.now() - 61 * 60 * 1000) } });
      const old = await api().get("/member/elite").set(bearer(token));
      expect(old.body.pendingCheckout).toBeNull();
    }
  });

  it("an abandoned Stripe checkout older than an hour is closed (session expired) before a new Stripe one", async () => {
    const { token, userId } = await member();
    await api().post("/member/elite/checkout").set(bearer(token)).send({ provider: "stripe" }).expect(200);
    await prisma.subscription.updateMany({ where: { userId }, data: { createdAt: new Date(Date.now() - 2 * 60 * 60 * 1000) } });
    const res = await api().post("/member/elite/checkout").set(bearer(token)).send({ provider: "stripe" });
    expect(res.status).toBe(200);
    expect(fakeStripe.sessions.cs_test_new.status).toBe("expired");
    expect(res.body.url).toBe("https://checkout.stripe.com/c/pay/cs_test_new_2");
    const rows = await prisma.subscription.findMany({ where: { userId }, orderBy: { createdAt: "asc" } });
    expect(rows.map((r) => r.status)).toEqual(["CANCELED", "PENDING"]);
    // Each attempt has its own idempotency key, so Stripe does not replay the expired session.
    const keys = fakeStripe.calls.filter((c) => c.method === "checkout.sessions.create").map((c) => (c.args[1] as any).idempotencyKey);
    expect(new Set(keys).size).toBe(2);
  });

  it("Stripe sessions can be paid for one hour, like the pending checkout", async () => {
    const { token } = await member();
    const before = Math.floor(Date.now() / 1000);
    await api().post("/member/elite/checkout").set(bearer(token)).send({ provider: "stripe" }).expect(200);
    const params = fakeStripe.calls.find((c) => c.method === "checkout.sessions.create")?.args[0] as any;
    expect(params.expires_at - before).toBeGreaterThanOrEqual(3600);
    expect(params.expires_at - before).toBeLessThanOrEqual(3605);
  });

  it("«Elegir otra forma de pago»: a recent Stripe checkout is expired and Mercado Pago opens", async () => {
    const { token, userId } = await member();
    await api().post("/member/elite/checkout").set(bearer(token)).send({ provider: "stripe" }).expect(200);
    const res = await api().post("/member/elite/checkout").set(bearer(token)).send({ provider: "mercadopago", replacePending: true });
    expect(res.status).toBe(200);
    expect(res.body.provider).toBe("mercadopago");
    expect(fakeStripe.sessions.cs_test_new.status).toBe("expired");
    const open = await prisma.subscription.findMany({ where: { userId, status: { in: ["PENDING", "ACTIVE"] } } });
    expect(open).toHaveLength(1);
    expect(open[0].provider).toBe("MERCADOPAGO");
  });

  it("«Elegir otra forma de pago»: a recent Mercado Pago checkout is canceled in Mercado Pago and Stripe opens", async () => {
    const { token, userId } = await member();
    const first = await startMp(token);
    const res = await api().post("/member/elite/checkout").set(bearer(token)).send({ provider: "stripe", replacePending: true });
    expect(res.status).toBe(200);
    expect(res.body.provider).toBe("stripe");
    expect(mp.preapprovals[first.pid].status).toBe("cancelled");
    expect((await prisma.subscription.findUniqueOrThrow({ where: { id: first.row.id } })).status).toBe("CANCELED");
    expect(await prisma.subscription.count({ where: { userId, status: "PENDING", provider: "STRIPE" } })).toBe(1);
  });

  it("«Elegir otra forma de pago» does not replace a checkout Mercado Pago already charged: it activates it", async () => {
    const { token, userId } = await member();
    const first = await startMp(token);
    authorize(first.pid);
    const res = await api().post("/member/elite/checkout").set(bearer(token)).send({ provider: "stripe", replacePending: true });
    expect(res.status).toBe(409);
    expect(res.body.code).toBe("ELITE_ACTIVE");
    expect(stripeMethods()).not.toContain("checkout.sessions.create");
    expect((await prisma.user.findUniqueOrThrow({ where: { id: userId } })).subscriptionStatus).toBe("ACTIVE");
  });

  it("without replacePending a recent checkout still blocks a second one", async () => {
    const { token } = await member();
    await startMp(token);
    const res = await api().post("/member/elite/checkout").set(bearer(token)).send({ provider: "stripe" });
    expect(res.status).toBe(409);
    expect(res.body.code).toBe("ELITE_CHECKOUT_PENDING");
    expect((await api().post("/member/elite/checkout").set(bearer(token)).send({ replacePending: "yes" })).status).toBe(400);
  });
});

describe("no call to Mercado Pago or Stripe while a database transaction is open, and per-member rate limits", () => {
  function trackTransactions() {
    const state = { depth: 0, externalInTx: [] as string[] };
    const original = prisma.$transaction.bind(prisma) as (...args: any[]) => any;
    const spy = vi.spyOn(prisma, "$transaction").mockImplementation(((arg: any, opts: any) => {
      if (typeof arg !== "function") return original(arg, opts);
      return original(async (tx: unknown) => {
        state.depth += 1;
        try {
          return await arg(tx);
        } finally {
          state.depth -= 1;
        }
      }, opts);
    }) as any);
    onTestFinished(() => spy.mockRestore());
    const inner = fetchSpy.getMockImplementation() as typeof fetch;
    fetchSpy.mockImplementation((async (input: any, init?: any) => {
      if (state.depth > 0) state.externalInTx.push(`fetch ${String(input)}`);
      return inner(input, init);
    }) as typeof fetch);
    const calls = fakeStripe.calls;
    const push = calls.push.bind(calls);
    calls.push = (...items: { method: string; args: unknown[] }[]) => {
      if (state.depth > 0) state.externalInTx.push(...items.map((i) => `stripe ${i.method}`));
      return push(...items);
    };
    return state;
  }

  it("checkout, webhook sync, GET sync, replacement and cancel read Mercado Pago outside transactions", async () => {
    const tracked = trackTransactions();
    const { token, userId } = await member();
    const first = await startMp(token);
    await api().get("/member/elite").set(bearer(token)).expect(200);
    await api().post("/member/elite/checkout").set(bearer(token)).send({ provider: "stripe", replacePending: true }).expect(200);
    await api().post("/member/elite/checkout").set(bearer(token)).send({ provider: "mercadopago", replacePending: true }).expect(200);
    const row = await prisma.subscription.findFirstOrThrow({ where: { userId, provider: "MERCADOPAGO", status: "PENDING" } });
    authorize(row.providerSubscriptionId as string);
    expect((await notify(row.providerSubscriptionId as string)).status).toBe(200);
    mp.payments["9100"] = { id: 9100, preapproval_id: first.pid, status: "processed", payment: { id: 555, status: "approved" } };
    authorize(first.pid);
    expect((await notify("9100", "subscription_authorized_payment")).status).toBe(200);
    expect((await api().post("/member/elite/cancel").set(bearer(token))).body).toMatchObject({ cancelAtPeriodEnd: true });
    expect(mp.calls.length).toBeGreaterThan(5);
    expect(tracked.externalInTx).toEqual([]);
  });

  it("GET /member/elite reads Mercado Pago at most once every 30 seconds per member", async () => {
    const { token } = await member();
    const { pid } = await startMp(token);
    mp.calls = [];
    vi.useFakeTimers({ toFake: ["Date"] });
    for (let i = 0; i < 4; i += 1) await api().get("/member/elite").set(bearer(token)).expect(200);
    expect(mpCalls("GET").filter((c) => c.path === `/preapproval/${pid}`)).toHaveLength(1);
    vi.setSystemTime(Date.now() + 31 * 1000);
    await api().get("/member/elite").set(bearer(token)).expect(200);
    expect(mpCalls("GET").filter((c) => c.path === `/preapproval/${pid}`)).toHaveLength(2);
  });

  it("limits checkout attempts to 5 every 10 minutes per member", async () => {
    const { token } = await member();
    const other = await member("otra@test.com");
    for (let i = 0; i < 5; i += 1) {
      expect((await api().post("/member/elite/checkout").set(bearer(token)).send({ provider: "stripe" })).status).not.toBe(429);
    }
    const blocked = await api().post("/member/elite/checkout").set(bearer(token)).send({ provider: "stripe" });
    expect(blocked.status).toBe(429);
    expect(blocked.headers["retry-after"]).toBe("600");
    expect((await api().post("/subscription/checkout").set(bearer(token))).status).toBe(429);
    // Other members are not affected.
    expect((await api().post("/member/elite/checkout").set(bearer(other.token)).send({})).status).toBe(200);
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.now() + 10 * 60 * 1000 + 1000);
    expect((await api().post("/member/elite/checkout").set(bearer(token)).send({ provider: "stripe" })).status).not.toBe(429);
  });
});

describe("switching between providers", () => {
  it("expires the customer's open Stripe Checkout sessions before a Mercado Pago checkout", async () => {
    const { token, userId } = await member();
    await prisma.user.update({ where: { id: userId }, data: { stripeCustomerId: "cus_test_1" } });
    fakeStripe.openSessions = [{ id: "cs_forgotten", status: "open", mode: "subscription", metadata: { userId } }];
    const res = await api().post("/member/elite/checkout").set(bearer(token)).send({});
    expect(res.status).toBe(200);
    expect(fakeStripe.openSessions[0].status).toBe("expired");
    expect(fakeStripe.calls.find((c) => c.method === "checkout.sessions.list")?.args[0]).toMatchObject({ customer: "cus_test_1", status: "open" });
  });

  it("a Stripe payment completed while Mercado Pago is only pending keeps Stripe and closes the pending checkout", async () => {
    const { token, userId } = await member();
    const { row, pid } = await startMp(token);
    fakeStripe.subs.sub_paid = stripeSub("sub_paid", "active", {
      latest_invoice: { id: "in_paid", status: "paid", payments: { data: [{ status: "paid", payment: { payment_intent: "pi_paid" } }] } },
    });
    fakeStripe.customerSubs = [fakeStripe.subs.sub_paid];
    const res = await sendStripeEvent({ type: "checkout.session.completed", data: { object: { metadata: { userId }, subscription: "sub_paid" } } });
    expect(res.status).toBe(200);
    expect(stripeMethods()).not.toContain("refunds.create");
    expect(stripeMethods()).not.toContain("subscriptions.cancel");
    expect(mp.preapprovals[pid].status).toBe("cancelled");
    expect((await prisma.subscription.findUniqueOrThrow({ where: { id: row.id } })).status).toBe("CANCELED");
    const user = await prisma.user.findUniqueOrThrow({ where: { id: userId } });
    expect(user).toMatchObject({ subscriptionStatus: "ACTIVE", stripeSubscriptionId: "sub_paid" });
    expect(await prisma.subscription.findFirstOrThrow({ where: { userId, status: "ACTIVE" } })).toMatchObject({ provider: "STRIPE", providerSubscriptionId: "sub_paid" });
  });

  it("but if that pending Mercado Pago checkout was charged too, Mercado Pago is kept and Stripe refunded", async () => {
    const { token, userId } = await member();
    const { pid } = await startMp(token);
    authorize(pid);
    fakeStripe.subs.sub_paid = stripeSub("sub_paid", "active", {
      latest_invoice: { id: "in_paid", status: "paid", payments: { data: [{ status: "paid", payment: { payment_intent: "pi_paid" } }] } },
    });
    await sendStripeEvent({ type: "checkout.session.completed", data: { object: { metadata: { userId }, subscription: "sub_paid" } } }).expect(200);
    expect(stripeMethods()).toEqual(expect.arrayContaining(["refunds.create", "subscriptions.cancel"]));
    expect(await prisma.subscription.findFirstOrThrow({ where: { userId, status: "ACTIVE" } })).toMatchObject({ provider: "MERCADOPAGO" });
  });
});

describe("Mercado Pago renewals and late charges", () => {
  it("stays active during the 3-day grace after the paid-through date (renewal charged a bit late)", async () => {
    const { token, userId } = await activeMpMember(new Date(Date.now() + 1 * DAY));
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.now() + 2 * DAY);
    expect((await api().get("/member/elite").set(bearer(token))).body).toMatchObject({ isElite: true, status: "ACTIVE" });
    expect((await prisma.subscription.findFirstOrThrow({ where: { userId } })).status).toBe("ACTIVE");
  });

  it("refunds a charge approved for a checkout we had already closed (old payment link paid late)", async () => {
    const { token, userId } = await member();
    const first = await startMp(token);
    await api().post("/member/elite/checkout").set(bearer(token)).send({ replacePending: true }).expect(200);
    expect(mp.preapprovals[first.pid].status).toBe("cancelled");
    // The old link is paid anyway, and Mercado Pago notifies the approved payment.
    authorize(first.pid);
    mp.payments["9200"] = { id: 9200, preapproval_id: first.pid, status: "processed", payment: { id: 777001, status: "approved" } };
    expect((await notify("9200", "subscription_authorized_payment")).status).toBe(200);
    expect(mp.refunds).toEqual([{ paymentId: "777001", key: "elite-refund:777001" }]);
    expect(mp.preapprovals[first.pid].status).toBe("cancelled");
    expect((await prisma.subscription.findUniqueOrThrow({ where: { id: first.row.id } })).status).toBe("CANCELED");
    expect((await prisma.user.findUniqueOrThrow({ where: { id: userId } })).subscriptionStatus).toBe("NONE");
    // A repeated notification asks for the refund with the same idempotency key.
    await notify("9200", "subscription_authorized_payment").expect(200);
    expect(new Set(mp.refunds.map((r) => r.key))).toEqual(new Set(["elite-refund:777001"]));
  });

  it("never refunds automatically a charge of a subscription that granted Elite (left for manual review)", async () => {
    const { token, pid } = await activeMpMember();
    await api().post("/member/elite/cancel").set(bearer(token)).expect(200);
    authorize(pid);
    mp.payments["9300"] = { id: 9300, preapproval_id: pid, status: "processed", payment: { id: 777002, status: "approved" } };
    expect((await notify("9300", "subscription_authorized_payment")).status).toBe(200);
    expect(mp.refunds).toEqual([]);
  });
});

describe("a preapproval of ours at another amount (e.g. the old $199 without IVA)", () => {
  const setAmount = (pid: string, amount: number) => {
    mp.preapprovals[pid].auto_recurring = { ...mp.preapprovals[pid].auto_recurring, transaction_amount: amount };
  };

  it("authorized and charged at $199: no Elite, the charge is refunded and the preapproval canceled", async () => {
    const { token, userId } = await member();
    const { row, pid } = await startMp(token);
    setAmount(pid, 199);
    authorize(pid);
    mp.payments["9900"] = { id: 9900, preapproval_id: pid, status: "processed", date_created: "2026-12-01T10:00:00.000-06:00", payment: { id: 990001, status: "approved" } };
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    onTestFinished(() => warn.mockRestore());
    const res = await notify(pid);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ received: true, ignored: true });
    expect(mp.refunds).toEqual([{ paymentId: "990001", key: "elite-refund:990001" }]);
    expect(mp.preapprovals[pid].status).toBe("cancelled");
    expect(await prisma.subscription.findUniqueOrThrow({ where: { id: row.id } })).toMatchObject({ status: "CANCELED", currentPeriodEnd: null });
    const user = await prisma.user.findUniqueOrThrow({ where: { id: userId } });
    expect(user.subscriptionStatus).not.toBe("ACTIVE");
    expect(JSON.stringify(warn.mock.calls)).not.toContain("@");
  });

  it("a retry (or the payment's own notification) never refunds twice", async () => {
    const { token } = await member();
    const { pid } = await startMp(token);
    setAmount(pid, 199);
    authorize(pid);
    mp.payments["9910"] = { id: 9910, preapproval_id: pid, status: "processed", date_created: "2026-12-01T10:00:00.000-06:00", payment: { id: 990011, status: "approved" } };
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    onTestFinished(() => error.mockRestore());
    expect((await notify(pid)).status).toBe(200);
    expect((await notify(pid)).status).toBe(200);
    expect((await notify("9910", "subscription_authorized_payment")).status).toBe(200);
    expect(new Set(mp.refunds.map((r) => r.key))).toEqual(new Set(["elite-refund:990011"]));
    expect(mp.refunds.length).toBe(1);
    // After the automatic refund nothing is flagged for manual review.
    expect(error.mock.calls.map((c) => String(c[0])).filter((m) => m.includes("a mano"))).toEqual([]);
  });

  it("the refund repeats with the same key if Mercado Pago answers the retry before recording it", async () => {
    const { token } = await member();
    const { pid } = await startMp(token);
    setAmount(pid, 199);
    authorize(pid);
    mp.payments["9915"] = { id: 9915, preapproval_id: pid, status: "processed", date_created: "2026-12-01T10:00:00.000-06:00", payment: { id: 990015, status: "approved" } };
    mp.failCancels = 1;
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    onTestFinished(() => error.mockRestore());
    // Refund done, cancellation failed: 500, and the retry only cancels.
    expect((await notify(pid)).status).toBe(500);
    expect((await notify(pid)).status).toBe(200);
    expect(mp.preapprovals[pid].status).toBe("cancelled");
    expect(mp.refunds).toEqual([{ paymentId: "990015", key: "elite-refund:990015" }]);
  });

  it("a transient error answers 500 and does not cancel the preapproval; the retry refunds and cancels", async () => {
    const { token } = await member();
    const { row, pid } = await startMp(token);
    setAmount(pid, 199);
    authorize(pid);
    mp.payments["9920"] = { id: 9920, preapproval_id: pid, status: "processed", date_created: "2026-12-01T10:00:00.000-06:00", payment: { id: 990021, status: "approved" } };
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    onTestFinished(() => error.mockRestore());
    // Mercado Pago cannot be read at all.
    mp.failWith = 502;
    expect((await notify(pid)).status).toBe(500);
    mp.failWith = null;
    expect((await prisma.subscription.findUniqueOrThrow({ where: { id: row.id } })).status).toBe("PENDING");
    // The refund fails with a 5xx.
    mp.failRefunds = 1;
    expect((await notify(pid)).status).toBe(500);
    expect(mp.refunds).toEqual([]);
    expect(mp.preapprovals[pid].status).toBe("authorized");
    expect(mpCalls("PUT")).toEqual([]);
    // Mercado Pago repeats the notification.
    expect((await notify(pid)).status).toBe(200);
    expect(mp.refunds).toEqual([{ paymentId: "990021", key: "elite-refund:990021" }]);
    expect(mp.preapprovals[pid].status).toBe("cancelled");
  });

  it("authorized at $199 without a charge yet: canceled in Mercado Pago, nothing to refund", async () => {
    const { token, userId } = await member();
    const { row, pid } = await startMp(token);
    setAmount(pid, 199);
    authorize(pid, { charged: 0 });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    onTestFinished(() => warn.mockRestore());
    expect((await notify(pid)).status).toBe(200);
    expect(mp.refunds).toEqual([]);
    expect(mp.preapprovals[pid].status).toBe("cancelled");
    expect((await prisma.subscription.findUniqueOrThrow({ where: { id: row.id } })).status).toBe("CANCELED");
    expect((await prisma.user.findUniqueOrThrow({ where: { id: userId } })).subscriptionStatus).not.toBe("ACTIVE");
    // The member can start a new checkout at the right price.
    const again = await api().post("/member/elite/checkout").set(bearer(token)).send({});
    expect(again.status).toBe(200);
    const fresh = await prisma.subscription.findFirstOrThrow({ where: { userId, status: "PENDING" } });
    expect(mp.preapprovals[fresh.providerSubscriptionId as string].auto_recurring.transaction_amount).toBe(230.84);
  });

  it("never takes Elite away: an active subscription whose terms change keeps its paid period, stops billing and is not refunded", async () => {
    const { userId, row, pid, periodEnd } = await activeMpMember();
    setAmount(pid, 199);
    mp.payments["9930"] = { id: 9930, preapproval_id: pid, status: "processed", date_created: "2026-12-01T10:00:00.000-06:00", payment: { id: 990031, status: "approved" } };
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    onTestFinished(() => warn.mockRestore());
    expect((await notify(pid)).status).toBe(200);
    expect(mp.refunds).toEqual([]);
    expect(mp.preapprovals[pid].status).toBe("cancelled");
    const saved = await prisma.subscription.findUniqueOrThrow({ where: { id: row.id } });
    expect(saved).toMatchObject({ status: "ACTIVE", cancelAtPeriodEnd: true });
    expect(saved.currentPeriodEnd?.getTime()).toBe(periodEnd.getTime());
    const user = await prisma.user.findUniqueOrThrow({ where: { id: userId } });
    expect(user).toMatchObject({ subscriptionStatus: "ACTIVE", subscriptionCancelAtPeriodEnd: true });
  });

  it("an active subscription at $230.84 is never canceled nor refunded by a notification", async () => {
    const { userId, row, pid } = await activeMpMember();
    expect((await notify(pid)).status).toBe(200);
    expect(mpCalls("PUT")).toEqual([]);
    expect(mp.refunds).toEqual([]);
    expect((await prisma.subscription.findUniqueOrThrow({ where: { id: row.id } })).status).toBe("ACTIVE");
    expect((await prisma.user.findUniqueOrThrow({ where: { id: userId } })).subscriptionStatus).toBe("ACTIVE");
  });
});

describe("checkout links are only returned for allowed payment hosts", () => {
  it("answers 502 and frees the slot when Mercado Pago returns a link outside its domains", async () => {
    const { token, userId } = await member();
    mp.initPoint = "https://mercadopago.com.mx.evil.example/checkout";
    const res = await api().post("/member/elite/checkout").set(bearer(token)).send({});
    expect(res.status).toBe(502);
    expect(JSON.stringify(res.body)).not.toContain("evil");
    expect(await prisma.subscription.count({ where: { userId, status: "PENDING" } })).toBe(0);
    expect(Object.values(mp.preapprovals)[0].status).toBe("cancelled");
  });

  it("answers 502 and expires the session when Stripe returns a link outside checkout.stripe.com", async () => {
    const { token, userId } = await member();
    fakeStripe.sessionUrl = "http://checkout.stripe.com/c/pay/cs_test_new";
    const res = await api().post("/member/elite/checkout").set(bearer(token)).send({ provider: "stripe" });
    expect(res.status).toBe(502);
    expect(fakeStripe.sessions.cs_test_new.status).toBe("expired");
    expect(await prisma.subscription.count({ where: { userId, status: "PENDING" } })).toBe(0);
  });

  it("isAllowedCheckoutUrl accepts only https on the allowlist", async () => {
    const { isAllowedCheckoutUrl } = await import("../src/lib/checkoutUrl");
    for (const ok of [
      "https://www.mercadopago.com.mx/subscriptions/checkout?preapproval_id=1",
      "https://mercadopago.com.mx/x",
      "https://sandbox.mercadopago.com/x",
      "https://checkout.stripe.com/c/pay/cs_1",
    ]) expect(isAllowedCheckoutUrl(ok)).toBe(true);
    for (const bad of [
      "http://www.mercadopago.com.mx/x",
      "https://mercadopago.com/x",
      "https://evilmercadopago.com/x",
      "https://www.mercadopago.com.mx.evil.example/x",
      "https://checkout.stripe.com.evil.example/x",
      "https://user:pass@checkout.stripe.com/x",
      "https://checkout.stripe.com:8443/x",
      "javascript:alert(1)",
      "",
      null,
    ]) expect(isAllowedCheckoutUrl(bad)).toBe(false);
  });

  it("a stored pending link outside the allowlist is not offered by GET /member/elite", async () => {
    const { token, userId } = await member();
    await startMp(token);
    await prisma.subscription.updateMany({ where: { userId }, data: { checkoutUrl: "https://evil.example/pay" } });
    expect((await api().get("/member/elite").set(bearer(token))).body.pendingCheckout).toBeNull();
    const res = await api().post("/member/elite/checkout").set(bearer(token)).send({});
    expect(res.status).toBe(409);
    expect(res.body.checkoutUrl).toBeNull();
  });
});

describe("late charges known only from the preapproval's notification", () => {
  async function replacedCheckout() {
    const { token, userId } = await member();
    const first = await startMp(token);
    await api().post("/member/elite/checkout").set(bearer(token)).send({ replacePending: true }).expect(200);
    expect(mp.preapprovals[first.pid].status).toBe("cancelled");
    return { token, userId, ...first };
  }

  it("refunds the latest approved charge of the preapproval with the usual idempotency key", async () => {
    const { userId, row, pid } = await replacedCheckout();
    // The old link is paid anyway; only subscription_preapproval is notified.
    authorize(pid);
    mp.payments["9400"] = { id: 9400, preapproval_id: pid, status: "processed", date_created: "2026-12-01T10:00:00.000-06:00", payment: { id: 778001, status: "approved" } };
    mp.payments["9401"] = { id: 9401, preapproval_id: pid, status: "processed", date_created: "2026-12-02T10:00:00.000-06:00", payment: { id: 778002, status: "approved" } };
    mp.payments["9402"] = { id: 9402, preapproval_id: pid, status: "recycling", date_created: "2026-12-03T10:00:00.000-06:00", payment: { id: 778003, status: "rejected" } };
    mp.payments["9403"] = { id: 9403, preapproval_id: "otra-preapproval", status: "processed", date_created: "2026-12-04T10:00:00.000-06:00", payment: { id: 778004, status: "approved" } };
    expect((await notify(pid)).status).toBe(200);
    expect(mp.refunds).toEqual([{ paymentId: "778002", key: "elite-refund:778002" }]);
    expect(mp.preapprovals[pid].status).toBe("cancelled");
    expect((await prisma.subscription.findUniqueOrThrow({ where: { id: row.id } })).status).toBe("CANCELED");
    expect((await prisma.user.findUniqueOrThrow({ where: { id: userId } })).subscriptionStatus).toBe("NONE");
    // The authorized_payment notification of the same charge asks with the same key.
    await notify("9401", "subscription_authorized_payment").expect(200);
    expect(new Set(mp.refunds.map((r) => r.key))).toEqual(new Set(["elite-refund:778002"]));
  });

  it("logs only ids for manual review when no approved payment can be found", async () => {
    const { row, pid } = await replacedCheckout();
    authorize(pid);
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    onTestFinished(() => error.mockRestore());
    expect((await notify(pid)).status).toBe(200);
    expect(mp.refunds).toEqual([]);
    const review = error.mock.calls.find((c) => String(c[0]).includes("revisar y reembolsar a mano"));
    expect(review?.[1]).toEqual({ subscription: row.id, preapproval: pid });
    expect(JSON.stringify(error.mock.calls)).not.toContain("@");
  });

  it("a notification of a rejected retry refunds the approved charge, never the rejected payment", async () => {
    const { row, pid } = await replacedCheckout();
    authorize(pid);
    mp.payments["9600"] = { id: 9600, preapproval_id: pid, status: "processed", date_created: "2026-12-01T10:00:00.000-06:00", payment: { id: 880001, status: "approved" } };
    mp.payments["9601"] = { id: 9601, preapproval_id: pid, status: "recycling", date_created: "2026-12-02T10:00:00.000-06:00", payment: { id: 880002, status: "rejected" } };
    expect((await notify("9601", "subscription_authorized_payment")).status).toBe(200);
    expect(mp.refunds).toEqual([{ paymentId: "880001", key: "elite-refund:880001" }]);
    expect(mp.preapprovals[pid].status).toBe("cancelled");
    expect((await prisma.subscription.findUniqueOrThrow({ where: { id: row.id } })).status).toBe("CANCELED");
  });

  it("a failed refund leaves the preapproval authorized, so Mercado Pago's retry still refunds it", async () => {
    const { pid } = await replacedCheckout();
    authorize(pid);
    mp.payments["9610"] = { id: 9610, preapproval_id: pid, status: "processed", date_created: "2026-12-01T10:00:00.000-06:00", payment: { id: 880011, status: "approved" } };
    mp.failRefunds = 1;
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    onTestFinished(() => error.mockRestore());
    const cancelsBefore = mpCalls("PUT").length;
    expect((await notify(pid)).status).toBe(500);
    expect(mp.refunds).toEqual([]);
    expect(mp.preapprovals[pid].status).toBe("authorized");
    expect(mpCalls("PUT").length).toBe(cancelsBefore);
    // Mercado Pago retries the notification.
    expect((await notify(pid)).status).toBe(200);
    expect(mp.refunds).toEqual([{ paymentId: "880011", key: "elite-refund:880011" }]);
    expect(mp.preapprovals[pid].status).toBe("cancelled");
  });

  it("refunds the latest of several approved charges and logs the older ones (ids only) for manual review", async () => {
    const { row, pid } = await replacedCheckout();
    authorize(pid, { charged: 2 });
    mp.payments["9620"] = { id: 9620, preapproval_id: pid, status: "processed", date_created: "2026-12-01T10:00:00.000-06:00", payment: { id: 880021, status: "approved" } };
    mp.payments["9621"] = { id: 9621, preapproval_id: pid, status: "processed", date_created: "2026-12-02T10:00:00.000-06:00", payment: { id: 880022, status: "approved" } };
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    onTestFinished(() => error.mockRestore());
    expect((await notify(pid)).status).toBe(200);
    expect(mp.refunds).toEqual([{ paymentId: "880022", key: "elite-refund:880022" }]);
    const review = error.mock.calls.find((c) => String(c[0]).includes("Varios cobros aprobados"));
    expect(String(review?.[0])).toContain("los anteriores se reembolsarán en la siguiente notificación o a mano");
    expect(review?.[1]).toEqual({ subscription: row.id, preapproval: pid, payments: ["880021"] });
    expect(JSON.stringify(error.mock.calls)).not.toContain("@");
  });

  it("a charged preapproval already canceled in Mercado Pago is logged (ids only) for manual review", async () => {
    const { row, pid } = await replacedCheckout();
    Object.assign(mp.preapprovals[pid], { status: "cancelled", summarized: { charged_quantity: 1, last_charged_date: new Date().toISOString() } });
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    onTestFinished(() => error.mockRestore());
    expect((await notify(pid)).status).toBe(200);
    expect(mp.refunds).toEqual([]);
    const review = error.mock.calls.find((c) => String(c[0]).includes("verificar a mano"));
    expect(review?.[1]).toEqual({ subscription: row.id, preapproval: pid });
    expect(JSON.stringify(error.mock.calls)).not.toContain("@");
  });

  it("after the automatic refund and cancellation, the canceled preapproval's notification asks for no manual review", async () => {
    const { pid } = await replacedCheckout();
    authorize(pid);
    mp.payments["9630"] = { id: 9630, preapproval_id: pid, status: "processed", date_created: "2026-12-01T10:00:00.000-06:00", payment: { id: 880031, status: "approved" } };
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    onTestFinished(() => error.mockRestore());
    expect((await notify(pid)).status).toBe(200);
    expect(mp.refunds).toEqual([{ paymentId: "880031", key: "elite-refund:880031" }]);
    expect(mp.preapprovals[pid].status).toBe("cancelled");
    // Mercado Pago notifies the cancellation we just made.
    expect((await notify(pid)).status).toBe(200);
    expect(error.mock.calls.map((c) => String(c[0])).filter((m) => m.includes("a mano"))).toEqual([]);
    expect(mp.refunds.length).toBe(1);
  });

  it("a canceled preapproval with a charge still approved is flagged with its payment ids", async () => {
    const { row, pid } = await replacedCheckout();
    Object.assign(mp.preapprovals[pid], { status: "cancelled", summarized: { charged_quantity: 1, last_charged_date: new Date().toISOString() } });
    mp.payments["9640"] = { id: 9640, preapproval_id: pid, status: "processed", date_created: "2026-12-01T10:00:00.000-06:00", payment: { id: 880041, status: "approved" } };
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    onTestFinished(() => error.mockRestore());
    expect((await notify(pid)).status).toBe(200);
    const review = error.mock.calls.find((c) => String(c[0]).includes("verificar a mano"));
    expect(review?.[1]).toEqual({ subscription: row.id, preapproval: pid, payments: ["880041"] });
  });

  it("refund done but cancellation failed: the retry only cancels, without asking to refund by hand", async () => {
    const { pid } = await replacedCheckout();
    authorize(pid);
    mp.payments["9650"] = { id: 9650, preapproval_id: pid, status: "processed", date_created: "2026-12-01T10:00:00.000-06:00", payment: { id: 880051, status: "approved" } };
    mp.failCancels = 1;
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    onTestFinished(() => error.mockRestore());
    expect((await notify(pid)).status).toBe(500);
    expect(mp.refunds).toEqual([{ paymentId: "880051", key: "elite-refund:880051" }]);
    expect(mp.preapprovals[pid].status).toBe("authorized");
    // Mercado Pago retries the notification, and then notifies the cancellation.
    expect((await notify(pid)).status).toBe(200);
    expect(mp.preapprovals[pid].status).toBe("cancelled");
    expect((await notify(pid)).status).toBe(200);
    expect(error.mock.calls.map((c) => String(c[0])).filter((m) => m.includes("a mano"))).toEqual([]);
    expect(mp.refunds.length).toBe(1);
  });

  it("a refund Mercado Pago refuses for good (4xx) is logged for review and the preapproval is still canceled", async () => {
    const { row, pid } = await replacedCheckout();
    authorize(pid);
    mp.payments["9660"] = { id: 9660, preapproval_id: pid, status: "processed", date_created: "2026-12-01T10:00:00.000-06:00", payment: { id: 880061, status: "approved" } };
    mp.failRefunds = 1;
    mp.failRefundStatus = 400;
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    onTestFinished(() => error.mockRestore());
    expect((await notify(pid)).status).toBe(200);
    expect(mp.refunds).toEqual([]);
    expect(mp.preapprovals[pid].status).toBe("cancelled");
    const review = error.mock.calls.find((c) => String(c[0]).includes("rechazó el reembolso"));
    expect(review?.[1]).toEqual({ subscription: row.id, payment: "880061", status: 400 });
    expect(JSON.stringify(error.mock.calls)).not.toContain("@");
  });

  it("a refund that fails with 429 or 5xx is still retried: the preapproval stays authorized", async () => {
    const { pid } = await replacedCheckout();
    authorize(pid);
    mp.payments["9670"] = { id: 9670, preapproval_id: pid, status: "processed", date_created: "2026-12-01T10:00:00.000-06:00", payment: { id: 880071, status: "approved" } };
    mp.failRefunds = 1;
    mp.failRefundStatus = 429;
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    onTestFinished(() => error.mockRestore());
    expect((await notify(pid)).status).toBe(500);
    expect(mp.preapprovals[pid].status).toBe("authorized");
    expect((await notify(pid)).status).toBe(200);
    expect(mp.refunds).toEqual([{ paymentId: "880071", key: "elite-refund:880071" }]);
    expect(mp.preapprovals[pid].status).toBe("cancelled");
  });

  for (const failure of [401, 403, 408, 409, 0] as const) {
    it(`a refund that fails with ${failure === 0 ? "a network error" : failure} is retried, never canceled as refused`, async () => {
      const { pid } = await replacedCheckout();
      authorize(pid);
      const paymentId = 880080 + failure;
      mp.payments[`97${failure}`] = { id: Number(`97${failure}`), preapproval_id: pid, status: "processed", date_created: "2026-12-01T10:00:00.000-06:00", payment: { id: paymentId, status: "approved" } };
      mp.failRefunds = 1;
      mp.failRefundStatus = failure || 500;
      mp.failRefundsNetwork = failure === 0;
      const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
      onTestFinished(() => error.mockRestore());
      expect((await notify(pid)).status).toBe(500);
      expect(mp.preapprovals[pid].status).toBe("authorized");
      expect(error.mock.calls.map((c) => String(c[0])).filter((m) => m.includes("rechazó el reembolso"))).toEqual([]);
      // Mercado Pago repeats the notification: the refund goes through, then the cancellation.
      expect((await notify(pid)).status).toBe(200);
      expect(mp.refunds).toEqual([{ paymentId: String(paymentId), key: `elite-refund:${paymentId}` }]);
      expect(mp.preapprovals[pid].status).toBe("cancelled");
    });
  }

  it("an authorized payment with an unsafe payment id never reaches the refund URL nor counts as refused", async () => {
    const { pid } = await replacedCheckout();
    authorize(pid);
    mp.payments["9790"] = { id: 9790, preapproval_id: pid, status: "processed", date_created: "2026-12-01T10:00:00.000-06:00", payment: { id: "../7", status: "approved" } };
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    onTestFinished(() => error.mockRestore());
    expect((await notify("9790", "subscription_authorized_payment")).status).toBe(200);
    expect(mpCalls("POST", "/v1/payments")).toEqual([]);
    expect(error.mock.calls.map((c) => String(c[0])).filter((m) => m.includes("rechazó el reembolso"))).toEqual([]);
  });

  it("only real Mercado Pago 4xx answers are permanent refund errors", () => {
    expect(isPermanentRefundError(new MercadoPagoError(400, "x", "response"))).toBe(true);
    expect(isPermanentRefundError(new MercadoPagoError(422, "x", "response"))).toBe(true);
    for (const status of [401, 403, 408, 409, 429, 500, 503]) {
      expect(isPermanentRefundError(new MercadoPagoError(status, "x", "response"))).toBe(false);
    }
    // Errors raised locally (refused id, network, not configured) are never permanent.
    expect(isPermanentRefundError(new MercadoPagoError(400, "x", "local"))).toBe(false);
    expect(isPermanentRefundError(new MercadoPagoError(0, "x"))).toBe(false);
    expect(isPermanentRefundError(new Error("x"))).toBe(false);
  });

  it("does not refund a preapproval that was never charged, nor one that granted Elite", async () => {
    const { pid } = await replacedCheckout();
    Object.assign(mp.preapprovals[pid], { status: "authorized", summarized: { charged_quantity: 0, last_charged_date: null } });
    await notify(pid).expect(200);
    expect(mpCalls("GET", "/authorized_payments")).toEqual([]);
    expect(mp.refunds).toEqual([]);

    await resetDb();
    mp.calls = [];
    const active = await activeMpMember();
    await api().post("/member/elite/cancel").set(bearer(active.token)).expect(200);
    authorize(active.pid);
    mp.payments["9500"] = { id: 9500, preapproval_id: active.pid, status: "processed", payment: { id: 779001, status: "approved" } };
    await notify(active.pid).expect(200);
    expect(mp.refunds).toEqual([]);
  });
});

describe("a month after the last charge is clamped to the last day of the next month", () => {
  const preapproval = (lastCharged: string, next: string | null = null) => ({
    status: "authorized",
    next_payment_date: next,
    summarized: { charged_quantity: 1, last_charged_date: lastCharged },
  }) as any;

  it("January 31 ends on February 28, or 29 in a leap year", () => {
    expect(mercadoPagoPeriodEnd(preapproval("2027-01-31T12:00:00.000Z"), null).toISOString()).toBe("2027-02-28T12:00:00.000Z");
    expect(mercadoPagoPeriodEnd(preapproval("2028-01-31T12:00:00.000Z"), null).toISOString()).toBe("2028-02-29T12:00:00.000Z");
    // The cap also wins over a later next charge date.
    expect(mercadoPagoPeriodEnd(preapproval("2027-01-31T12:00:00.000Z", "2027-03-03T12:00:00.000Z"), null).toISOString()).toBe("2027-02-28T12:00:00.000Z");
  });

  it("keeps the same day when the next month has it", () => {
    expect(mercadoPagoPeriodEnd(preapproval("2027-03-31T08:00:00.000Z"), null).toISOString()).toBe("2027-04-30T08:00:00.000Z");
    expect(mercadoPagoPeriodEnd(preapproval("2027-12-15T08:00:00.000Z"), null).toISOString()).toBe("2028-01-15T08:00:00.000Z");
  });
});

describe("Elite lasts at most a month and 3 days after the last approved charge", () => {
  it("caps the paid period at one month after the last charge, without adding the grace twice", async () => {
    const lastCharged = new Date("2026-11-10T12:00:00.000Z");
    const p = {
      id: "x", status: "authorized", next_payment_date: "2026-12-30T12:00:00.000Z",
      summarized: { charged_quantity: 1, last_charged_date: lastCharged.toISOString() },
    };
    expect(mercadoPagoPeriodEnd(p, null, new Date("2026-11-11T00:00:00.000Z")).toISOString()).toBe("2026-12-10T12:00:00.000Z");
    // A next charge date earlier than the cap is used as it is.
    expect(mercadoPagoPeriodEnd({ ...p, next_payment_date: "2026-12-09T12:00:00.000Z" }, null).toISOString()).toBe("2026-12-09T12:00:00.000Z");
  });

  it("a member whose renewal never arrives loses Elite 3 days after the capped date", async () => {
    const lastCharged = new Date(Date.now() - 2 * DAY);
    const { pid, userId } = await (async () => {
      const m = await member();
      const { pid } = await startMp(m.token);
      // Mercado Pago reports a next charge date far beyond a month after the charge.
      authorize(pid, { lastCharged, next: new Date(lastCharged.getTime() + 60 * DAY) });
      await notify(pid).expect(200);
      return { ...m, pid };
    })();
    const cap = new Date(lastCharged);
    cap.setUTCMonth(cap.getUTCMonth() + 1);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: userId } })).subscriptionRenewsAt?.toISOString()).toBe(cap.toISOString());
    vi.useFakeTimers({ toFake: ["Date"] });
    // A fresh login: the original token has expired by then.
    const login = async () => (await api().post("/auth/login").send({ plazaSlug: TEST_PLAZA_SLUG, email: "ana@test.com", password: "secret123" }).expect(200)).body.token as string;
    vi.setSystemTime(cap.getTime() + 3 * DAY - 60 * 1000);
    expect((await api().get("/member/elite").set(bearer(await login())).expect(200)).body.isElite).toBe(true);
    vi.setSystemTime(cap.getTime() + 3 * DAY + 60 * 1000);
    expect((await api().get("/member/elite").set(bearer(await login())).expect(200)).body.isElite).toBe(false);
    await notify(pid).expect(200);
    expect((await prisma.subscription.findFirstOrThrow({ where: { providerSubscriptionId: pid } })).status).toBe("PAST_DUE");
  });
});

describe("GET /member/elite reads Stripe when the paid-through date passed", () => {
  async function stripeMember(renewsAt: Date, extra: Record<string, unknown> = {}) {
    const m = await member();
    await prisma.user.update({
      where: { id: m.userId },
      data: { stripeSubscriptionId: "sub_r4_1", subscriptionStatus: "ACTIVE", subscriptionRenewsAt: renewsAt, subscriptionCancelAtPeriodEnd: false, ...extra },
    });
    await prisma.subscription.create({ data: { userId: m.userId, provider: "STRIPE", providerSubscriptionId: "sub_r4_1", status: "ACTIVE", currentPeriodEnd: renewsAt } });
    return m;
  }
  const retrievals = () => fakeStripe.calls.filter((c) => c.method === "subscriptions.retrieve");

  it("applies a renewal Stripe already charged although customer.subscription.updated never arrived", async () => {
    const { token, userId } = await stripeMember(new Date(Date.now() - 60 * 1000));
    const next = Math.floor((Date.now() + 30 * DAY) / 1000);
    fakeStripe.subs.sub_r4_1 = stripeSub("sub_r4_1", "active", { items: { data: [{ current_period_end: next, quantity: 1, price: ELITE_PRICE }] } });
    const res = await api().get("/member/elite").set(bearer(token)).expect(200);
    expect(res.body).toMatchObject({ isElite: true, status: "ACTIVE", provider: "stripe" });
    expect(new Date(res.body.renewsAt).getTime()).toBe(next * 1000);
    expect((await prisma.subscription.findFirstOrThrow({ where: { userId } })).currentPeriodEnd?.getTime()).toBe(next * 1000);
  });

  it("ends Elite at once when Stripe reports the renewal unpaid or the subscription canceled", async () => {
    const { token } = await stripeMember(new Date(Date.now() - 60 * 1000));
    fakeStripe.subs.sub_r4_1 = stripeSub("sub_r4_1", "past_due");
    expect((await api().get("/member/elite").set(bearer(token))).body).toMatchObject({ isElite: false, status: "PAST_DUE" });
    await resetDb();
    const gone = await stripeMember(new Date(Date.now() - 60 * 1000));
    delete fakeStripe.subs.sub_r4_1;
    expect((await api().get("/member/elite").set(bearer(gone.token))).body).toMatchObject({ isElite: false, status: "CANCELED" });
  });

  it("reads Stripe at most once every 30 seconds, and keeps the stored state on errors", async () => {
    const { token, userId } = await stripeMember(new Date(Date.now() - 60 * 1000));
    const retrieve = vi.fn(() => { throw new Error("Stripe down"); });
    fakeStripe.subs = new Proxy({}, { get: (_t, key) => (key === "sub_r4_1" ? retrieve() : undefined) }) as Record<string, any>;
    for (let i = 0; i < 3; i += 1) {
      expect((await api().get("/member/elite").set(bearer(token))).body).toMatchObject({ isElite: true, status: "ACTIVE" });
    }
    expect(retrievals()).toHaveLength(1);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: userId } })).subscriptionStatus).toBe("ACTIVE");
  });

  it("does not call Stripe before the date, with a pending cancellation, or for a canceled member", async () => {
    const future = await stripeMember(new Date(Date.now() + 5 * DAY));
    await api().get("/member/elite").set(bearer(future.token)).expect(200);
    await resetDb();
    const pending = await stripeMember(new Date(Date.now() - 60 * 1000), { subscriptionCancelAtPeriodEnd: true });
    await api().get("/member/elite").set(bearer(pending.token)).expect(200);
    await resetDb();
    const canceled = await stripeMember(new Date(Date.now() - 60 * 1000), { subscriptionStatus: "CANCELED" });
    await api().get("/member/elite").set(bearer(canceled.token)).expect(200);
    expect(retrievals()).toEqual([]);
  });
});

describe("cancel, resume and confirm are limited per member", () => {
  it("allows 10 calls every 10 minutes per member across /member/elite and /subscription", async () => {
    const { token } = await member();
    const other = await member("otra@test.com");
    const calls = [
      () => api().post("/member/elite/cancel").set(bearer(token)),
      () => api().post("/member/elite/resume").set(bearer(token)),
      () => api().get("/member/elite/confirm?session_id=cs_missing").set(bearer(token)),
      () => api().post("/subscription/cancel").set(bearer(token)),
      () => api().post("/subscription/resume").set(bearer(token)),
      () => api().get("/subscription/confirm?session_id=cs_missing").set(bearer(token)),
    ];
    for (let i = 0; i < 10; i += 1) expect((await calls[i % calls.length]()).status).not.toBe(429);
    for (const call of calls) {
      const blocked = await call();
      expect(blocked.status).toBe(429);
      expect(blocked.body.code).toBe("RATE_LIMITED");
      expect(blocked.headers["retry-after"]).toBe("600");
    }
    expect((await api().post("/member/elite/cancel").set(bearer(other.token))).status).not.toBe(429);
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.now() + 10 * 60 * 1000 + 1000);
    expect((await api().post("/member/elite/cancel").set(bearer(token))).status).not.toBe(429);
  });
});
