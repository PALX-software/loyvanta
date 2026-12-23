import crypto from "crypto";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "../src/lib/prisma";
import { verifyMercadoPagoSignature } from "../src/lib/mercadopago";
import { api, bearer, createAdmin, createRetailer, createStore, registerUser, resetDb } from "./helpers";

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

  const [, resource, id] = url.pathname.split("/");
  if (resource === "preapproval" && method === "POST" && !id) {
    mp.counter += 1;
    const pid = `2c9380848f${String(mp.counter).padStart(6, "0")}`;
    mp.preapprovals[pid] = {
      id: pid,
      status: "pending",
      external_reference: body.external_reference,
      payer_email: body.payer_email,
      init_point: `https://www.mercadopago.com.mx/subscriptions/checkout?preapproval_id=${pid}`,
      auto_recurring: body.auto_recurring,
      summarized: { charged_quantity: 0, last_charged_date: null },
      next_payment_date: null,
    };
    return json(201, mp.preapprovals[pid]);
  }
  if (resource === "preapproval" && id) {
    const found = mp.preapprovals[id];
    if (!found) return json(404, { message: "not found" });
    if (method === "PUT") Object.assign(found, body);
    return json(200, found);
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
          const s = { id: "cs_test_new", url: "https://checkout.stripe.test/cs_test_new", status: "open", mode: "subscription", metadata: { userId: fakeStripe.userId } };
          fakeStripe.sessions[s.id] = s;
          return s;
        }),
        list: rec("checkout.sessions.list", () => ({ data: [] })),
        retrieve: rec("checkout.sessions.retrieve", (id: string) => {
          if (!fakeStripe.sessions[id]) throw missing();
          return fakeStripe.sessions[id];
        }),
        expire: rec("checkout.sessions.expire", (id: string) => {
          fakeStripe.sessions[id].status = "expired";
          return fakeStripe.sessions[id];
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
const stripeSub = (id: string, status: string, extra: Record<string, unknown> = {}) => ({
  id, status, customer: "cus_test_1", created: 1_700_000_000, latest_invoice: null, cancel_at_period_end: false,
  items: { data: [{ current_period_end: Math.floor((Date.now() + 20 * DAY) / 1000) }] }, ...extra,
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
  fakeStripe.calls = [];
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
  it("uses Mercado Pago by default: a monthly $199 MXN preapproval tied to our subscription id", async () => {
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
      auto_recurring: { frequency: 1, frequency_type: "months", transaction_amount: 199, currency_id: "MXN" },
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
    expect(res.body).toEqual({ url: "https://checkout.stripe.test/cs_test_new", provider: "stripe" });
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
    expect(status.body).toMatchObject({ isElite: true, provider: "mercadopago", cancelAtPeriodEnd: false, canResume: false, priceMxn: 199, defaultProvider: "mercadopago" });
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

  it("ignores signed events for unknown ids, preapprovals that are not ours, other terms and unhandled types", async () => {
    const { token, userId } = await member();
    const { row, pid } = await startMp(token);
    expect((await notify("2c9380848f000999")).body).toMatchObject({ received: true, ignored: true });
    expect((await notify("123", "payment")).body).toMatchObject({ received: true, ignored: true });
    expect((await notify("8001", "subscription_authorized_payment")).body).toMatchObject({ received: true, ignored: true });

    authorize(pid);
    mp.preapprovals[pid].external_reference = "someone-else";
    expect((await notify(pid)).body).toMatchObject({ ignored: true });
    mp.preapprovals[pid].external_reference = row.id;
    mp.preapprovals[pid].auto_recurring = { ...mp.preapprovals[pid].auto_recurring, transaction_amount: 1 };
    expect((await notify(pid)).body).toMatchObject({ ignored: true });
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
    vi.setSystemTime(Date.now() + 2 * DAY);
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
