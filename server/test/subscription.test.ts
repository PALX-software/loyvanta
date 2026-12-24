import Stripe from "stripe";
import { afterAll, beforeAll, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { prisma } from "../src/lib/prisma";
import { memberBilling } from "../src/lib/memberBilling";
import { api, bearer, createAdmin, createRetailer, createStore, registerUser, resetDb } from "./helpers";

// El cobro a socios está cerrado; aquí se abre para cubrir la integración con Stripe.
memberBilling.open = true;

const WEBHOOK_SECRET = "whsec_test_only_not_a_real_secret";

// Minimal fake Stripe client: one paid Checkout session whose subscription status
// each test controls, plus recorders for the calls that would reach Stripe. Webhook
// signatures are checked with the real Stripe library, offline.
const ELITE_PRICE = vi.hoisted(() => ({ unit_amount: 23084, currency: "mxn", recurring: { interval: "month", interval_count: 1 } }));
const fake = vi.hoisted(() => ({
  userId: "",
  subscriptionStatus: "active",
  // Subscriptions with their own state, by id; any other id answers with subscriptionStatus.
  subs: {} as Record<string, any>,
  // What subscriptions.list returns for the member's customer (newest first, like Stripe).
  customerSubs: [] as any[],
  // When set, the matching Stripe call throws this instead of answering.
  retrieveError: null as unknown,
  cancelError: null as unknown,
  updateError: null as unknown,
  listErrors: [] as unknown[],
  customerCreateError: null as unknown,
  sessionCreateError: null as unknown,
  refundError: null as unknown,
  voidError: null as unknown,
  expireError: null as unknown,
  openSessions: [] as object[],
  calls: [] as { method: string; args: unknown[] }[],
}));
vi.mock("../src/lib/stripe", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/lib/stripe")>();
  const { default: RealStripe } = await import("stripe");
  const record = (method: string, result: (...args: any[]) => unknown) => async (...args: unknown[]) => {
    fake.calls.push({ method, args });
    return result(...args);
  };
  const subscription = (id: string) =>
    fake.subs[id] ?? {
      id, status: fake.subscriptionStatus, customer: "cus_test_1", created: 1_700_000_000, latest_invoice: null,
      // Stripe always reports the paid-through date of the current period.
      items: { data: [{ current_period_end: Math.floor((Date.now() + 30 * 86_400_000) / 1000), quantity: 1, price: ELITE_PRICE }] },
    };
  let customerCount = 0;
  const client = {
    customers: {
      create: record("customers.create", () => {
        if (fake.customerCreateError) throw fake.customerCreateError;
        customerCount += 1;
        return { id: customerCount === 1 ? "cus_test_1" : `cus_test_${customerCount}` };
      }),
    },
    checkout: {
      sessions: {
        create: record("checkout.sessions.create", () => {
          if (fake.sessionCreateError) throw fake.sessionCreateError;
          return { id: "cs_test_new", url: "https://checkout.stripe.com/c/pay/cs_test_new" };
        }),
        retrieve: async (id: string) => ({
          id, payment_status: "paid", subscription: "sub_test_1", customer: "cus_test_1", metadata: { userId: fake.userId },
        }),
        list: record("checkout.sessions.list", () => ({ data: fake.openSessions })),
        expire: record("checkout.sessions.expire", (id: string) => {
          if (fake.expireError) throw fake.expireError;
          return { id, status: "expired" };
        }),
      },
    },
    subscriptions: {
      retrieve: record("subscriptions.retrieve", (id: string) => {
        if (fake.retrieveError) throw fake.retrieveError;
        return subscription(id);
      }),
      list: record("subscriptions.list", () => {
        const err = fake.listErrors.shift();
        if (err) throw err;
        return { data: fake.customerSubs.map((s) => fake.subs[s.id] ?? s) };
      }),
      update: record("subscriptions.update", (id: string, params: { cancel_at_period_end?: boolean }) => {
        if (fake.updateError) throw fake.updateError;
        const updated = { ...subscription(id), cancel_at_period_end: Boolean(params.cancel_at_period_end) };
        fake.subs[id] = updated;
        return updated;
      }),
      cancel: record("subscriptions.cancel", (id: string) => {
        if (fake.cancelError) throw fake.cancelError;
        if (fake.subs[id]) fake.subs[id] = { ...fake.subs[id], status: "canceled" };
        return { id, status: "canceled" };
      }),
    },
    invoices: {
      voidInvoice: record("invoices.voidInvoice", (id: string) => {
        if (fake.voidError) throw fake.voidError;
        return { id, status: "void" };
      }),
    },
    refunds: {
      create: record("refunds.create", () => {
        if (fake.refundError) throw fake.refundError;
        return { id: "re_test_1", status: "succeeded" };
      }),
    },
    webhooks: new RealStripe("sk_test_offline_only").webhooks,
  };
  return { ...actual, getStripe: () => client, isStripeConfigured: () => true };
});

const originalWebhookSecret = process.env.STRIPE_WEBHOOK_SECRET;
beforeAll(() => {
  process.env.STRIPE_WEBHOOK_SECRET = WEBHOOK_SECRET;
});
beforeEach(async () => {
  await resetDb();
  fake.calls = [];
  fake.subscriptionStatus = "active";
  fake.subs = {};
  fake.customerSubs = [];
  fake.retrieveError = null;
  fake.cancelError = null;
  fake.updateError = null;
  fake.listErrors = [];
  fake.customerCreateError = null;
  fake.sessionCreateError = null;
  fake.refundError = null;
  fake.expireError = null;
  fake.voidError = null;
  fake.openSessions = [];
  process.env.STRIPE_WEBHOOK_SECRET = WEBHOOK_SECRET;
});
afterAll(async () => {
  if (originalWebhookSecret === undefined) delete process.env.STRIPE_WEBHOOK_SECRET;
  else process.env.STRIPE_WEBHOOK_SECRET = originalWebhookSecret;
  await prisma.$disconnect();
});

const stripeError = (message: string, code?: string) =>
  new Stripe.errors.StripeInvalidRequestError({ type: "invalid_request_error", message, code });

const methods = () => fake.calls.map((c) => c.method);

describe("GET /subscription/confirm", () => {
  it("activates Elite when the Checkout subscription is active", async () => {
    const { token, userId } = await registerUser();
    fake.userId = userId;
    fake.subscriptionStatus = "active";
    const res = await api().get("/subscription/confirm?session_id=cs_test_1").set(bearer(token));
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: "ACTIVE", isElite: true });
  });

  it("does not reactivate Elite from an old paid session after the subscription was canceled", async () => {
    const { token, userId } = await registerUser();
    fake.userId = userId;
    await prisma.user.update({
      where: { id: userId },
      data: { subscriptionStatus: "CANCELED", stripeSubscriptionId: "sub_test_1" },
    });
    for (const status of ["canceled", "incomplete_expired", "past_due", "unpaid"]) {
      fake.subscriptionStatus = status;
      const res = await api().get("/subscription/confirm?session_id=cs_test_1").set(bearer(token));
      expect(res.status).toBe(200);
      // The subscription's current status in Stripe is saved; none of these grant Elite.
      expect(res.body).toEqual({ status: status === "past_due" ? "PAST_DUE" : "CANCELED", isElite: false });
    }
  });
});

const signer = new Stripe("sk_test_offline_only");

function sendEvent(event: object, secret = WEBHOOK_SECRET) {
  const payload = JSON.stringify({ id: "evt_test", object: "event", ...event });
  const signature = signer.webhooks.generateTestHeaderString({ payload, secret });
  return api().post("/subscription/webhook").set("Content-Type", "application/json").set("Stripe-Signature", signature).send(payload);
}

async function eliteMember(email = "ana@test.com", subscriptionId = "sub_test_1") {
  const member = await registerUser(email);
  await prisma.user.update({
    where: { id: member.userId },
    data: {
      subscriptionStatus: "ACTIVE", stripeSubscriptionId: subscriptionId, stripeCustomerId: `cus_${subscriptionId}`,
      subscriptionRenewsAt: new Date(Date.now() + 30 * 86_400_000),
    },
  });
  return member;
}

describe("POST /subscription/webhook", () => {
  it("rejects a missing, forged or stale signature without changing anything", async () => {
    const { userId } = await eliteMember();
    const event = { type: "customer.subscription.deleted", data: { object: { id: "sub_test_1" } } };
    const payload = JSON.stringify(event);

    const missing = await api().post("/subscription/webhook").set("Content-Type", "application/json").send(payload);
    expect(missing.status).toBe(400);
    expect((await sendEvent(event, "whsec_attacker")).status).toBe(400);
    const stale = signer.webhooks.generateTestHeaderString({ payload, secret: WEBHOOK_SECRET, timestamp: Math.floor(Date.now() / 1000) - 3600 });
    expect((await api().post("/subscription/webhook").set("Content-Type", "application/json").set("Stripe-Signature", stale).send(payload)).status).toBe(400);
    // A valid signature over different bytes does not verify the tampered body.
    const signature = signer.webhooks.generateTestHeaderString({ payload, secret: WEBHOOK_SECRET });
    const tampered = payload.replace("sub_test_1", "sub_test_2");
    expect((await api().post("/subscription/webhook").set("Content-Type", "application/json").set("Stripe-Signature", signature).send(tampered)).status).toBe(400);

    expect((await prisma.user.findUniqueOrThrow({ where: { id: userId } })).subscriptionStatus).toBe("ACTIVE");
  });

  it("answers 503 when the webhook secret is not configured", async () => {
    delete process.env.STRIPE_WEBHOOK_SECRET;
    const res = await sendEvent({ type: "customer.subscription.deleted", data: { object: { id: "sub_test_1" } } });
    expect(res.status).toBe(503);
  });

  it("customer.subscription.updated sets the status and renewal date of that subscription only", async () => {
    const ana = await eliteMember();
    const luis = await eliteMember("luis@test.com", "sub_test_2");
    const periodEnd = 1_900_000_000;

    // Stripe's current state of the subscription, which the webhook re-reads.
    fake.subs.sub_test_1 = { id: "sub_test_1", status: "past_due", items: { data: [{ current_period_end: periodEnd, quantity: 1, price: ELITE_PRICE }] } };
    const pastDue = await sendEvent({
      type: "customer.subscription.updated",
      data: { object: { id: "sub_test_1", object: "subscription", status: "past_due", items: { data: [{ current_period_end: periodEnd, quantity: 1, price: ELITE_PRICE }] } } },
    });
    expect(pastDue.status).toBe(200);
    expect(pastDue.body).toEqual({ received: true });
    const saved = await prisma.user.findUniqueOrThrow({ where: { id: ana.userId } });
    expect(saved.subscriptionStatus).toBe("PAST_DUE");
    expect(saved.subscriptionRenewsAt?.getTime()).toBe(periodEnd * 1000);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: luis.userId } })).subscriptionStatus).toBe("ACTIVE");

    fake.subs.sub_test_1 = { id: "sub_test_1", status: "active", items: { data: [{ quantity: 1, price: ELITE_PRICE }] } };
    await sendEvent({ type: "customer.subscription.updated", data: { object: { id: "sub_test_1", status: "active", items: { data: [{ quantity: 1, price: ELITE_PRICE }] } } } }).expect(200);
    expect((await api().get("/subscription").set(bearer(ana.token))).body).toMatchObject({ status: "ACTIVE", isElite: true });

    fake.subs.sub_test_1 = { id: "sub_test_1", status: "unpaid", items: { data: [{ quantity: 1, price: ELITE_PRICE }] } };
    await sendEvent({ type: "customer.subscription.updated", data: { object: { id: "sub_test_1", status: "unpaid", items: { data: [{ quantity: 1, price: ELITE_PRICE }] } } } }).expect(200);
    expect((await api().get("/subscription").set(bearer(ana.token))).body).toMatchObject({ status: "CANCELED", isElite: false });
  });

  it("customer.subscription.updated treats trialing as Elite, like /confirm does", async () => {
    const { token } = await eliteMember();
    fake.subscriptionStatus = "trialing";
    await sendEvent({ type: "customer.subscription.updated", data: { object: { id: "sub_test_1", status: "trialing", items: { data: [{ quantity: 1, price: ELITE_PRICE }] } } } }).expect(200);
    expect((await api().get("/subscription").set(bearer(token))).body).toMatchObject({ status: "ACTIVE", isElite: true });
  });

  it("customer.subscription.deleted cancels Elite and stops the 2x on purchases", async () => {
    const { userId, token } = await eliteMember();
    fake.subscriptionStatus = "canceled";
    await sendEvent({ type: "customer.subscription.deleted", data: { object: { id: "sub_test_1", object: "subscription" } } }).expect(200);
    expect((await api().get("/subscription").set(bearer(token))).body).toMatchObject({ status: "CANCELED", isElite: false });

    const store = await createStore();
    const retailerToken = await createRetailer(store.id);
    const { memberCode } = await prisma.user.findUniqueOrThrow({ where: { id: userId } });
    const award = await api().post("/retailer/points/award").set(bearer(retailerToken)).send({ memberCode, amountSpent: 100 });
    expect(award.body.pointsEarned).toBe(100);
  });

  it("ignores events for unknown subscriptions and unhandled event types", async () => {
    const { userId } = await eliteMember();
    await sendEvent({ type: "customer.subscription.deleted", data: { object: { id: "sub_other" } } }).expect(200);
    await sendEvent({ type: "invoice.paid", data: { object: { id: "in_1", subscription: "sub_test_1" } } }).expect(200);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: userId } })).subscriptionStatus).toBe("ACTIVE");
  });
});

describe("GET /subscription", () => {
  it("returns the member's status and the Elite price", async () => {
    const { token } = await registerUser();
    const res = await api().get("/subscription").set(bearer(token));
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: "NONE", isElite: false, renewsAt: null, cancelAtPeriodEnd: false, priceMxn: 230.84, priceBaseMxn: 199, ivaRate: 0.16, configured: true });
  });

  it("is only for members", async () => {
    const store = await createStore();
    for (const token of [await createRetailer(store.id), await createAdmin()]) {
      expect((await api().get("/subscription").set(bearer(token))).status).toBe(403);
      expect((await api().post("/subscription/checkout").set(bearer(token))).status).toBe(403);
      expect((await api().get("/subscription/confirm?session_id=cs_test_1").set(bearer(token))).status).toBe(403);
    }
    expect(fake.calls).toEqual([]);
  });
});

describe("POST /subscription/checkout", () => {
  it("creates the Stripe customer once and a monthly Elite Checkout tied to the member", async () => {
    const { token, userId } = await registerUser();

    const res = await api().post("/subscription/checkout").set(bearer(token));
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ url: "https://checkout.stripe.com/c/pay/cs_test_new" });
    expect(methods()).toEqual(["customers.create", "subscriptions.list", "checkout.sessions.list", "checkout.sessions.create"]);
    expect(fake.calls[0].args[0]).toMatchObject({ email: "ana@test.com", metadata: { userId } });
    expect(fake.calls[0].args[1]).toEqual({ idempotencyKey: `elite-customer:${userId}` });
    expect(fake.calls[1].args[0]).toMatchObject({ customer: "cus_test_1", status: "all" });
    expect(fake.calls[2].args[0]).toMatchObject({ customer: "cus_test_1", status: "open" });
    const session = fake.calls[3].args[0] as any;
    expect(session).toMatchObject({ mode: "subscription", customer: "cus_test_1", metadata: { userId } });
    expect(session.line_items[0].price_data).toMatchObject({ currency: "mxn", unit_amount: 23084, recurring: { interval: "month" } });
    expect((await prisma.user.findUniqueOrThrow({ where: { id: userId } })).stripeCustomerId).toBe("cus_test_1");

    fake.calls = [];
    await api().post("/subscription/checkout").set(bearer(token)).expect(200);
    expect(methods()).toEqual(["subscriptions.list", "checkout.sessions.list", "checkout.sessions.create"]);
  });

  it("refuses a second subscription for a member whose subscription Stripe still reports active", async () => {
    for (const status of ["active", "trialing"]) {
      await resetDb();
      fake.calls = [];
      fake.subscriptionStatus = status;
      const { token } = await eliteMember();
      const res = await api().post("/subscription/checkout").set(bearer(token));
      expect(res.status).toBe(409);
      expect(methods()).toEqual(["subscriptions.retrieve"]);
    }
  });

  it("re-syncs a locally canceled member that Stripe still bills and refuses a second subscription", async () => {
    const { token, userId } = await eliteMember();
    await prisma.user.update({ where: { id: userId }, data: { subscriptionStatus: "CANCELED" } });
    fake.subscriptionStatus = "active";
    expect((await api().post("/subscription/checkout").set(bearer(token))).status).toBe(409);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: userId } })).subscriptionStatus).toBe("ACTIVE");
  });

  it("lets a member renew when the local ACTIVE is stale (lost deleted webhook) and syncs the status", async () => {
    const { token, userId } = await eliteMember();
    fake.subscriptionStatus = "canceled";
    const res = await api().post("/subscription/checkout").set(bearer(token));
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ url: "https://checkout.stripe.com/c/pay/cs_test_new" });
    expect(methods()).toEqual(["subscriptions.retrieve", "subscriptions.list", "checkout.sessions.list", "checkout.sessions.create"]);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: userId } })).subscriptionStatus).toBe("CANCELED");
  });

  it("treats a subscription Stripe no longer knows as canceled", async () => {
    const { token, userId } = await eliteMember();
    fake.retrieveError = stripeError("No such subscription: 'sub_test_1'", "resource_missing");
    expect((await api().post("/subscription/checkout").set(bearer(token))).status).toBe(200);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: userId } })).subscriptionStatus).toBe("CANCELED");
  });

  it("fails closed with 503 when Stripe cannot confirm the current subscription", async () => {
    const { token, userId } = await eliteMember();
    fake.retrieveError = new Stripe.errors.StripeConnectionError({ message: "network down" });
    const res = await api().post("/subscription/checkout").set(bearer(token));
    expect(res.status).toBe(503);
    expect(methods()).toEqual(["subscriptions.retrieve"]);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: userId } })).subscriptionStatus).toBe("ACTIVE");
  });

  it("allows checkout for a CANCELED member", async () => {
    const { token, userId } = await eliteMember();
    await prisma.user.update({ where: { id: userId }, data: { subscriptionStatus: "CANCELED" } });
    fake.subscriptionStatus = "canceled";
    expect((await api().post("/subscription/checkout").set(bearer(token))).status).toBe(200);
    expect(methods()).not.toContain("subscriptions.cancel");
  });

  it("allows checkout for a PAST_DUE member after canceling the old subscription so it stops retrying charges", async () => {
    for (const status of ["past_due", "unpaid", "incomplete"]) {
      await resetDb();
      fake.calls = [];
      fake.subscriptionStatus = status;
      const { token, userId } = await eliteMember();
      await prisma.user.update({ where: { id: userId }, data: { subscriptionStatus: "PAST_DUE" } });
      const res = await api().post("/subscription/checkout").set(bearer(token));
      expect(res.status).toBe(200);
      expect(methods()).toEqual(["subscriptions.retrieve", "subscriptions.retrieve", "subscriptions.cancel", "subscriptions.list", "checkout.sessions.list", "checkout.sessions.create"]);
      expect(fake.calls[1].args).toEqual(["sub_test_1", { expand: ["latest_invoice"] }]);
      expect(fake.calls[2].args[0]).toBe("sub_test_1");
      expect((await prisma.user.findUniqueOrThrow({ where: { id: userId } })).subscriptionStatus).toBe("CANCELED");
    }
  });

  it("does not cancel the stored past_due subscription when its latest invoice was just paid", async () => {
    const { token, userId } = await eliteMember();
    await prisma.user.update({ where: { id: userId }, data: { subscriptionStatus: "PAST_DUE" } });
    fake.subs.sub_test_1 = { id: "sub_test_1", status: "past_due", customer: "cus_test_1", created: 1, latest_invoice: { id: "in_paid", status: "paid" }, items: { data: [{ quantity: 1, price: ELITE_PRICE }] } };
    const res = await api().post("/subscription/checkout").set(bearer(token));
    expect(res.status).toBe(409);
    expect(methods()).not.toContain("subscriptions.cancel");
    expect(methods()).not.toContain("checkout.sessions.create");
  });

  it("does not open a new Checkout when the old PAST_DUE subscription cannot be canceled", async () => {
    const { token, userId } = await eliteMember();
    await prisma.user.update({ where: { id: userId }, data: { subscriptionStatus: "PAST_DUE" } });
    fake.subscriptionStatus = "past_due";
    fake.cancelError = new Stripe.errors.StripeAPIError({ message: "stripe down" });
    expect((await api().post("/subscription/checkout").set(bearer(token))).status).toBe(503);
    expect(methods()).not.toContain("checkout.sessions.create");
    expect((await prisma.user.findUniqueOrThrow({ where: { id: userId } })).subscriptionStatus).toBe("PAST_DUE");
  });

  it("does not create a second payable Checkout: reuses the member's open session", async () => {
    const { token, userId } = await registerUser();
    await prisma.user.update({ where: { id: userId }, data: { stripeCustomerId: "cus_test_1" } });
    fake.openSessions = [
      { id: "cs_other", mode: "subscription", url: "https://checkout.stripe.com/c/pay/cs_other", metadata: { userId: "someone-else" } },
      { id: "cs_open", mode: "subscription", url: "https://checkout.stripe.com/c/pay/cs_open", metadata: { userId }, line_items: { data: [{ quantity: 1, price: ELITE_PRICE }] } },
    ];
    const res = await api().post("/subscription/checkout").set(bearer(token));
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ url: "https://checkout.stripe.com/c/pay/cs_open" });
    expect(methods()).toEqual(["subscriptions.list", "checkout.sessions.list"]);
    // The amount of each open session is read (line_items expanded).
    expect(fake.calls.find((c) => c.method === "checkout.sessions.list")?.args[0]).toMatchObject({ expand: ["data.line_items"] });
  });

  it("expires an open session of the member at another amount (e.g. $199) and creates one at $230.84", async () => {
    const { token, userId } = await registerUser();
    await prisma.user.update({ where: { id: userId }, data: { stripeCustomerId: "cus_test_1" } });
    const oldPrice = { ...ELITE_PRICE, unit_amount: 19900 };
    fake.openSessions = [
      { id: "cs_old", mode: "subscription", url: "https://checkout.stripe.com/c/pay/cs_old", metadata: { userId }, line_items: { data: [{ quantity: 1, price: oldPrice }] } },
      // A session whose line items were not returned is not trusted either.
      { id: "cs_unknown", mode: "subscription", url: "https://checkout.stripe.com/c/pay/cs_unknown", metadata: { userId } },
    ];
    const res = await api().post("/subscription/checkout").set(bearer(token));
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ url: "https://checkout.stripe.com/c/pay/cs_test_new" });
    expect(fake.calls.filter((c) => c.method === "checkout.sessions.expire").map((c) => c.args[0])).toEqual(["cs_old", "cs_unknown"]);
    const create = fake.calls.find((c) => c.method === "checkout.sessions.create");
    expect((create?.args[0] as any).line_items[0].price_data.unit_amount).toBe(23084);
  });

  it("answers 503 and creates no session when the session at another amount cannot be expired", async () => {
    const { token, userId } = await registerUser();
    await prisma.user.update({ where: { id: userId }, data: { stripeCustomerId: "cus_test_1" } });
    fake.openSessions = [
      { id: "cs_old", mode: "subscription", url: "https://checkout.stripe.com/c/pay/cs_old", metadata: { userId }, line_items: { data: [{ quantity: 1, price: { ...ELITE_PRICE, unit_amount: 19900 } }] } },
    ];
    fake.expireError = new Stripe.errors.StripeAPIError({ message: "stripe down" });
    const res = await api().post("/subscription/checkout").set(bearer(token));
    expect(res.status).toBe(503);
    expect(methods()).not.toContain("checkout.sessions.create");
  });

  it("sends the same idempotency key for back-to-back checkouts so Stripe returns one session", async () => {
    const { token, userId } = await registerUser();
    await prisma.user.update({ where: { id: userId }, data: { stripeCustomerId: "cus_test_1" } });
    // Pin the clock to the middle of a 10-minute window so both requests share it.
    const now = vi.spyOn(Date, "now").mockReturnValue(Math.floor(Date.now() / 600_000) * 600_000 + 300_000);
    onTestFinished(() => now.mockRestore());
    await Promise.all([
      api().post("/subscription/checkout").set(bearer(token)).expect(200),
      api().post("/subscription/checkout").set(bearer(token)).expect(200),
    ]);
    const keys = fake.calls.filter((c) => c.method === "checkout.sessions.create").map((c) => (c.args[1] as any)?.idempotencyKey);
    expect(keys).toHaveLength(2);
    // Includes our pending Subscription row (the checkout attempt) both requests share.
    const pending = await prisma.subscription.findFirstOrThrow({ where: { userId, status: "PENDING" } });
    expect(keys[0]).toMatch(new RegExp(`^elite-checkout:23084:${userId}:cus_test_1:none:${pending.id}:\\d+$`));
    expect(keys[1]).toBe(keys[0]);
  });
});

describe("POST /subscription/cancel (Elite stays until the end of the paid period)", () => {
  const PERIOD_END = 1_900_000_000; // seconds; a date in the future
  const live = (extra: Record<string, unknown> = {}) => ({
    id: "sub_test_1", status: "active", customer: "cus_test_1", created: 1_700_000_000, latest_invoice: null,
    cancel_at_period_end: false, items: { data: [{ current_period_end: PERIOD_END, quantity: 1, price: ELITE_PRICE }] }, ...extra,
  });

  it("stops renewal in Stripe but keeps Elite and the 2x until the period ends", async () => {
    const { token, userId } = await eliteMember();
    fake.subs.sub_test_1 = live();
    const res = await api().post("/subscription/cancel").set(bearer(token));
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: "ACTIVE", cancelAtPeriodEnd: true, activeUntil: new Date(PERIOD_END * 1000).toISOString() });
    expect(methods()).toEqual(["subscriptions.retrieve", "subscriptions.update"]);
    expect(fake.calls[1].args).toEqual(["sub_test_1", { cancel_at_period_end: true }]);
    expect(methods()).not.toContain("subscriptions.cancel");

    const status = await api().get("/subscription").set(bearer(token));
    expect(status.body).toMatchObject({ status: "ACTIVE", isElite: true, cancelAtPeriodEnd: true });
    expect(new Date(status.body.renewsAt).getTime()).toBe(PERIOD_END * 1000);

    const store = await createStore();
    const retailerToken = await createRetailer(store.id);
    const { memberCode } = await prisma.user.findUniqueOrThrow({ where: { id: userId } });
    const award = await api().post("/retailer/points/award").set(bearer(retailerToken)).send({ memberCode, amountSpent: 100 });
    expect(award.body.pointsEarned).toBe(200);
  });

  it("ends Elite when Stripe deletes the subscription at the period end", async () => {
    const { token, userId } = await eliteMember();
    fake.subs.sub_test_1 = live();
    await api().post("/subscription/cancel").set(bearer(token)).expect(200);
    fake.subs.sub_test_1 = live({ status: "canceled", cancel_at_period_end: true });
    await sendEvent({ type: "customer.subscription.deleted", data: { object: { id: "sub_test_1", object: "subscription" } } }).expect(200);
    const saved = await prisma.user.findUniqueOrThrow({ where: { id: userId } });
    expect(saved.subscriptionStatus).toBe("CANCELED");
    expect(saved.subscriptionCancelAtPeriodEnd).toBe(false);
    expect((await api().get("/subscription").set(bearer(token))).body).toMatchObject({ isElite: false, cancelAtPeriodEnd: false });
  });

  it("is idempotent: a second cancel does not call Stripe's update again", async () => {
    const { token } = await eliteMember();
    fake.subs.sub_test_1 = live({ cancel_at_period_end: true });
    const res = await api().post("/subscription/cancel").set(bearer(token));
    expect(res.status).toBe(200);
    expect(res.body.cancelAtPeriodEnd).toBe(true);
    expect(methods()).toEqual(["subscriptions.retrieve"]);
  });

  it("customer.subscription.updated keeps the pending cancellation in sync", async () => {
    const { userId } = await eliteMember();
    fake.subs.sub_test_1 = live({ cancel_at_period_end: true });
    await sendEvent({ type: "customer.subscription.updated", data: { object: { id: "sub_test_1", status: "active" } } }).expect(200);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: userId } })).subscriptionCancelAtPeriodEnd).toBe(true);
    fake.subs.sub_test_1 = live({ cancel_at_period_end: false });
    await sendEvent({ type: "customer.subscription.updated", data: { object: { id: "sub_test_1", status: "active" } } }).expect(200);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: userId } })).subscriptionCancelAtPeriodEnd).toBe(false);
  });

  it("refuses a new checkout while a cancellation is pending and points to Reanudar", async () => {
    const { token } = await eliteMember();
    fake.subs.sub_test_1 = live();
    await api().post("/subscription/cancel").set(bearer(token)).expect(200);
    fake.calls = [];
    const res = await api().post("/subscription/checkout").set(bearer(token));
    expect(res.status).toBe(409);
    expect(res.body.code).toBe("ELITE_CANCEL_PENDING");
    expect(methods()).not.toContain("checkout.sessions.create");
  });

  it("cancels at once a subscription that is not billing a paid period (past_due)", async () => {
    const { token, userId } = await eliteMember();
    await prisma.user.update({ where: { id: userId }, data: { subscriptionStatus: "PAST_DUE" } });
    fake.subs.sub_test_1 = live({ status: "past_due" });
    const res = await api().post("/subscription/cancel").set(bearer(token));
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: "CANCELED", cancelAtPeriodEnd: false, activeUntil: null });
    expect(methods()).toEqual(["subscriptions.retrieve", "subscriptions.cancel"]);
  });

  it("treats a subscription already canceled or unknown in Stripe as canceled instead of failing", async () => {
    const { token, userId } = await eliteMember();
    fake.retrieveError = stripeError("No such subscription: 'sub_test_1'", "resource_missing");
    const res = await api().post("/subscription/cancel").set(bearer(token));
    expect(res.status).toBe(200);
    expect(res.body.status).toBe("CANCELED");
    expect((await prisma.user.findUniqueOrThrow({ where: { id: userId } })).subscriptionStatus).toBe("CANCELED");
  });

  it("answers 503 and changes nothing when Stripe cannot be reached", async () => {
    const { token, userId } = await eliteMember();
    fake.subs.sub_test_1 = live();
    fake.updateError = new Stripe.errors.StripeConnectionError({ message: "offline" });
    const res = await api().post("/subscription/cancel").set(bearer(token));
    expect(res.status).toBe(503);
    expect(res.body.code).toBe("STRIPE_UNAVAILABLE");
    const saved = await prisma.user.findUniqueOrThrow({ where: { id: userId } });
    expect(saved.subscriptionStatus).toBe("ACTIVE");
    expect(saved.subscriptionCancelAtPeriodEnd).toBe(false);
  });

  it("answers 400 when the member has no subscription", async () => {
    const { token } = await registerUser();
    expect((await api().post("/subscription/cancel").set(bearer(token))).status).toBe(400);
    expect(fake.calls).toEqual([]);
  });
});

describe("Elite lapse and checkout sync after a pending cancellation (review fixes)", () => {
  const sub = (extra: Record<string, unknown> = {}) => ({
    id: "sub_test_1", status: "active", customer: "cus_test_1", created: 1_700_000_000, latest_invoice: null,
    cancel_at_period_end: true, items: { data: [{ current_period_end: 1_900_000_000, quantity: 1, price: ELITE_PRICE }] }, ...extra,
  });

  it("ends Elite and the 2x at the paid-through date even if Stripe's deleted webhook never arrives", async () => {
    const { token, userId } = await eliteMember();
    await prisma.user.update({
      where: { id: userId },
      data: { subscriptionCancelAtPeriodEnd: true, subscriptionRenewsAt: new Date(Date.now() - 60_000) },
    });
    const status = await api().get("/subscription").set(bearer(token));
    expect(status.body).toMatchObject({ status: "CANCELED", isElite: false, cancelAtPeriodEnd: false });
    const wallet = await api().get("/wallet").set(bearer(token));
    expect(wallet.body.isElite).toBe(false);

    const store = await createStore();
    const retailerToken = await createRetailer(store.id);
    const { memberCode } = await prisma.user.findUniqueOrThrow({ where: { id: userId } });
    const award = await api().post("/retailer/points/award").set(bearer(retailerToken)).send({ memberCode, amountSpent: 100 });
    expect(award.body.pointsEarned).toBe(100);
  });

  it("credits 1x (never rejects the purchase) for a pending cancellation with no stored date", async () => {
    const { userId } = await eliteMember();
    await prisma.user.update({ where: { id: userId }, data: { subscriptionCancelAtPeriodEnd: true, subscriptionRenewsAt: null } });
    const store = await createStore();
    const retailerToken = await createRetailer(store.id);
    const { memberCode } = await prisma.user.findUniqueOrThrow({ where: { id: userId } });
    const award = await api().post("/retailer/points/award").set(bearer(retailerToken)).send({ memberCode, amountSpent: 100 });
    expect(award.status).toBe(200);
    expect(award.body.pointsEarned).toBe(100);
  });

  it("keeps Elite and the 2x right up to the paid-through date", async () => {
    const { token, userId } = await eliteMember();
    await prisma.user.update({
      where: { id: userId },
      data: { subscriptionCancelAtPeriodEnd: true, subscriptionRenewsAt: new Date(Date.now() + 60 * 60_000) },
    });
    expect((await api().get("/subscription").set(bearer(token))).body).toMatchObject({ isElite: true, cancelAtPeriodEnd: true });
    const store = await createStore();
    const retailerToken = await createRetailer(store.id);
    const { memberCode } = await prisma.user.findUniqueOrThrow({ where: { id: userId } });
    const award = await api().post("/retailer/points/award").set(bearer(retailerToken)).send({ memberCode, amountSpent: 100 });
    expect(award.body.pointsEarned).toBe(200);
  });

  it("checkout uses Stripe's pending cancellation (not a stale local flag) and syncs it", async () => {
    const { token, userId } = await eliteMember();
    fake.subs.sub_test_1 = sub();
    const res = await api().post("/subscription/checkout").set(bearer(token));
    expect(res.status).toBe(409);
    expect(res.body.code).toBe("ELITE_CANCEL_PENDING");
    const saved = await prisma.user.findUniqueOrThrow({ where: { id: userId } });
    expect(saved.subscriptionCancelAtPeriodEnd).toBe(true);
    expect(saved.subscriptionRenewsAt?.getTime()).toBe(1_900_000_000 * 1000);
  });

  it("checkout finds a cancel-pending live subscription in the customer list and points to Reanudar", async () => {
    const { token, userId } = await registerUser();
    await prisma.user.update({ where: { id: userId }, data: { stripeCustomerId: "cus_test_1" } });
    fake.customerSubs = [sub({ id: "sub_unsaved" })];
    const res = await api().post("/subscription/checkout").set(bearer(token));
    expect(res.status).toBe(409);
    expect(res.body.code).toBe("ELITE_CANCEL_PENDING");
    const saved = await prisma.user.findUniqueOrThrow({ where: { id: userId } });
    expect(saved).toMatchObject({ subscriptionStatus: "ACTIVE", stripeSubscriptionId: "sub_unsaved", subscriptionCancelAtPeriodEnd: true });
    expect(methods()).not.toContain("checkout.sessions.create");
  });

  it("clears a stale pending flag when the stored subscription ended and another live one is found", async () => {
    const { token, userId } = await eliteMember();
    await prisma.user.update({ where: { id: userId }, data: { subscriptionCancelAtPeriodEnd: true } });
    fake.subs.sub_test_1 = sub({ status: "canceled" });
    fake.customerSubs = [sub({ id: "sub_renewing", cancel_at_period_end: false })];
    const res = await api().post("/subscription/checkout").set(bearer(token));
    expect(res.status).toBe(409);
    expect(res.body.code).toBeUndefined();
    const saved = await prisma.user.findUniqueOrThrow({ where: { id: userId } });
    expect(saved).toMatchObject({ stripeSubscriptionId: "sub_renewing", subscriptionCancelAtPeriodEnd: false, subscriptionStatus: "ACTIVE" });
  });
});

describe("POST /subscription/resume", () => {
  const live = (extra: Record<string, unknown> = {}) => ({
    id: "sub_test_1", status: "active", customer: "cus_test_1", created: 1_700_000_000, latest_invoice: null,
    cancel_at_period_end: true, items: { data: [{ current_period_end: 1_900_000_000, quantity: 1, price: ELITE_PRICE }] }, ...extra,
  });

  it("undoes a pending cancellation so Elite renews again", async () => {
    const { token, userId } = await eliteMember();
    await prisma.user.update({ where: { id: userId }, data: { subscriptionCancelAtPeriodEnd: true } });
    fake.subs.sub_test_1 = live();
    const res = await api().post("/subscription/resume").set(bearer(token));
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ status: "ACTIVE", cancelAtPeriodEnd: false });
    expect(fake.calls[1]).toEqual({ method: "subscriptions.update", args: ["sub_test_1", { cancel_at_period_end: false }] });
    expect((await prisma.user.findUniqueOrThrow({ where: { id: userId } })).subscriptionCancelAtPeriodEnd).toBe(false);
  });

  it("answers 409 once the period already ended, and syncs the member as canceled", async () => {
    const { token, userId } = await eliteMember();
    await prisma.user.update({ where: { id: userId }, data: { subscriptionCancelAtPeriodEnd: true } });
    fake.subs.sub_test_1 = live({ status: "canceled" });
    const res = await api().post("/subscription/resume").set(bearer(token));
    expect(res.status).toBe(409);
    expect(methods()).not.toContain("subscriptions.update");
    const saved = await prisma.user.findUniqueOrThrow({ where: { id: userId } });
    expect(saved.subscriptionStatus).toBe("CANCELED");
    expect(saved.subscriptionCancelAtPeriodEnd).toBe(false);
  });

  it("is refused for retailer and admin tokens", async () => {
    const store = await createStore();
    expect((await api().post("/subscription/resume").set(bearer(await createRetailer(store.id)))).status).toBe(403);
    expect((await api().post("/subscription/resume").set(bearer(await createAdmin()))).status).toBe(403);
  });
});

// --- Regression tests for the independent review of the Elite billing flow ---

const paidInvoice = (id: string, payment: Record<string, string>) => ({
  id,
  status: "paid",
  payments: { data: [{ status: "paid", payment }] },
});

function stripeSub(id: string, status: string, created: number, latestInvoice: unknown = null) {
  return {
    id, status, customer: "cus_test_1", created, latest_invoice: latestInvoice,
    items: { data: [{ current_period_end: Math.floor((Date.now() + 30 * 86_400_000) / 1000), quantity: 1, price: ELITE_PRICE }] },
  };
}

async function memberWithCustomer(email = "ana@test.com") {
  const member = await registerUser(email);
  await prisma.user.update({ where: { id: member.userId }, data: { stripeCustomerId: "cus_test_1" } });
  return member;
}

describe("checkout uses Stripe's subscriptions as the source of truth (no double charge)", () => {
  it("refuses a new Checkout when Stripe bills an active subscription never saved locally, and saves it", async () => {
    for (const status of ["active", "trialing"]) {
      await resetDb();
      fake.calls = [];
      const { token, userId } = await memberWithCustomer();
      fake.customerSubs = [stripeSub("sub_orphan", status, 1_700_000_100)];
      const res = await api().post("/subscription/checkout").set(bearer(token));
      expect(res.status).toBe(409);
      expect(methods()).not.toContain("checkout.sessions.create");
      expect(fake.calls.find((c) => c.method === "subscriptions.list")?.args[0]).toMatchObject({
        customer: "cus_test_1", status: "all", limit: 10,
      });
      const saved = await prisma.user.findUniqueOrThrow({ where: { id: userId } });
      expect(saved.stripeSubscriptionId).toBe("sub_orphan");
      expect(saved.subscriptionStatus).toBe("ACTIVE");
    }
  });

  it("cancels an unsaved past_due subscription and voids its open invoice before opening a new Checkout", async () => {
    const { token } = await memberWithCustomer();
    fake.customerSubs = [stripeSub("sub_old", "past_due", 1_700_000_100)];
    fake.subs.sub_old = stripeSub("sub_old", "past_due", 1_700_000_100, { id: "in_open", status: "open" });
    const res = await api().post("/subscription/checkout").set(bearer(token));
    expect(res.status).toBe(200);
    const order = methods();
    expect(order.indexOf("subscriptions.cancel")).toBeGreaterThan(-1);
    expect(order.indexOf("subscriptions.cancel")).toBeLessThan(order.indexOf("checkout.sessions.create"));
    expect(fake.calls.find((c) => c.method === "subscriptions.cancel")?.args[0]).toBe("sub_old");
    expect(fake.calls.find((c) => c.method === "invoices.voidInvoice")?.args[0]).toBe("in_open");
    const retrieve = fake.calls.find((c) => c.method === "subscriptions.retrieve" && c.args[0] === "sub_old");
    expect(retrieve?.args[1]).toMatchObject({ expand: expect.arrayContaining(["latest_invoice"]) });
  });

  it("does not cancel a past_due subscription whose latest invoice was just paid, nor open a new Checkout", async () => {
    const { token } = await memberWithCustomer();
    fake.customerSubs = [stripeSub("sub_old", "past_due", 1_700_000_100)];
    fake.subs.sub_old = stripeSub("sub_old", "past_due", 1_700_000_100, { id: "in_paid", status: "paid" });
    const res = await api().post("/subscription/checkout").set(bearer(token));
    expect(res.status).toBe(409);
    expect(methods()).not.toContain("subscriptions.cancel");
    expect(methods()).not.toContain("checkout.sessions.create");
  });

  it("fails closed with 503 STRIPE_UNAVAILABLE when Stripe cannot list the member's subscriptions", async () => {
    const { token } = await memberWithCustomer();
    fake.listErrors = [new Stripe.errors.StripeConnectionError({ message: "network down" })];
    const res = await api().post("/subscription/checkout").set(bearer(token));
    expect(res.status).toBe(503);
    expect(res.body.code).toBe("STRIPE_UNAVAILABLE");
    expect(methods()).not.toContain("checkout.sessions.create");
  });
});

describe("a duplicate paid subscription is not silently overwritten", () => {
  it("checkout.session.completed keeps the earliest active subscription, refunds and cancels the duplicate", async () => {
    const { userId } = await eliteMember("ana@test.com", "sub_first");
    await prisma.user.update({ where: { id: userId }, data: { stripeCustomerId: "cus_test_1" } });
    fake.subs.sub_first = stripeSub("sub_first", "active", 1_700_000_000);
    fake.subs.sub_second = stripeSub("sub_second", "active", 1_700_000_500, paidInvoice("in_second", { type: "payment_intent", payment_intent: "pi_second" }));
    fake.customerSubs = [fake.subs.sub_second, fake.subs.sub_first];

    await sendEvent({
      type: "checkout.session.completed",
      data: { object: { id: "cs_dup", object: "checkout.session", subscription: "sub_second", customer: "cus_test_1", metadata: { userId } } },
    }).expect(200);

    const saved = await prisma.user.findUniqueOrThrow({ where: { id: userId } });
    expect(saved.stripeSubscriptionId).toBe("sub_first");
    expect(saved.subscriptionStatus).toBe("ACTIVE");
    const refund = fake.calls.find((c) => c.method === "refunds.create");
    expect(refund?.args[0]).toMatchObject({ payment_intent: "pi_second", reason: "duplicate" });
    expect(refund?.args[1]).toMatchObject({ idempotencyKey: expect.stringContaining("in_second") });
    expect(fake.calls.filter((c) => c.method === "subscriptions.cancel").map((c) => c.args[0])).toEqual(["sub_second"]);
  });

  it("/confirm keeps an earlier unsaved active subscription and refunds the new duplicate's charge", async () => {
    const { token, userId } = await memberWithCustomer();
    fake.userId = userId;
    fake.subs.sub_orphan = stripeSub("sub_orphan", "active", 1_700_000_000);
    fake.subs.sub_test_1 = stripeSub("sub_test_1", "active", 1_700_000_900, paidInvoice("in_dup", { type: "charge", charge: "ch_dup" }));
    fake.customerSubs = [fake.subs.sub_test_1, fake.subs.sub_orphan];

    const res = await api().get("/subscription/confirm?session_id=cs_test_1").set(bearer(token));
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: "ACTIVE", isElite: true });
    expect((await prisma.user.findUniqueOrThrow({ where: { id: userId } })).stripeSubscriptionId).toBe("sub_orphan");
    expect(fake.calls.find((c) => c.method === "refunds.create")?.args[0]).toMatchObject({ charge: "ch_dup" });
    expect(fake.calls.filter((c) => c.method === "subscriptions.cancel").map((c) => c.args[0])).toEqual(["sub_test_1"]);
  });

  it("a retried webhook does not fail when the duplicate's charge was already refunded", async () => {
    const { userId } = await eliteMember("ana@test.com", "sub_first");
    fake.subs.sub_first = stripeSub("sub_first", "active", 1_700_000_000);
    fake.subs.sub_second = stripeSub("sub_second", "active", 1_700_000_500, paidInvoice("in_second", { type: "payment_intent", payment_intent: "pi_second" }));
    fake.customerSubs = [fake.subs.sub_second, fake.subs.sub_first];
    fake.refundError = stripeError("Charge has already been refunded.", "charge_already_refunded");
    await sendEvent({
      type: "checkout.session.completed",
      data: { object: { id: "cs_dup", object: "checkout.session", subscription: "sub_second", metadata: { userId } } },
    }).expect(200);
    expect(fake.calls.filter((c) => c.method === "subscriptions.cancel").map((c) => c.args[0])).toEqual(["sub_second"]);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: userId } })).stripeSubscriptionId).toBe("sub_first");
  });
});

describe("webhooks apply the subscription's current status in Stripe, not the event payload", () => {
  it("an out-of-order customer.subscription.updated 'active' does not re-activate a canceled subscription", async () => {
    const { userId } = await eliteMember();
    await prisma.user.update({ where: { id: userId }, data: { subscriptionStatus: "CANCELED" } });
    fake.subscriptionStatus = "canceled";
    await sendEvent({
      type: "customer.subscription.updated",
      data: { object: { id: "sub_test_1", object: "subscription", status: "active", items: { data: [{ quantity: 1, price: ELITE_PRICE }] } } },
    }).expect(200);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: userId } })).subscriptionStatus).toBe("CANCELED");
  });

  it("customer.subscription.deleted reads Stripe and leaves Elite on when Stripe still reports a live subscription", async () => {
    const { userId } = await eliteMember();
    fake.subscriptionStatus = "active";
    await sendEvent({ type: "customer.subscription.deleted", data: { object: { id: "sub_test_1", object: "subscription" } } }).expect(200);
    expect(fake.calls.some((c) => c.method === "subscriptions.retrieve" && c.args[0] === "sub_test_1")).toBe(true);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: userId } })).subscriptionStatus).toBe("ACTIVE");
  });

  it("a late checkout.session.completed does not activate Elite for a subscription Stripe reports canceled or unpaid", async () => {
    for (const status of ["canceled", "unpaid", "incomplete_expired"]) {
      await resetDb();
      const { userId } = await registerUser();
      fake.subs.sub_late = stripeSub("sub_late", status, 1_700_000_000);
      await sendEvent({
        type: "checkout.session.completed",
        data: { object: { id: "cs_late", object: "checkout.session", subscription: "sub_late", metadata: { userId } } },
      }).expect(200);
      expect((await prisma.user.findUniqueOrThrow({ where: { id: userId } })).subscriptionStatus).not.toBe("ACTIVE");
    }
  });
});

describe("Stripe errors while starting a Checkout", () => {
  it("answers 503 STRIPE_UNAVAILABLE in Spanish when creating the Stripe customer fails", async () => {
    const { token, userId } = await registerUser();
    fake.customerCreateError = new Stripe.errors.StripeConnectionError({ message: "network down" });
    const res = await api().post("/subscription/checkout").set(bearer(token));
    expect(res.status).toBe(503);
    expect(res.body).toMatchObject({ code: "STRIPE_UNAVAILABLE", error: expect.stringMatching(/Stripe/) });
    expect((await prisma.user.findUniqueOrThrow({ where: { id: userId } })).stripeCustomerId).toBeNull();
  });

  it("answers 503 STRIPE_UNAVAILABLE when creating the Checkout session fails", async () => {
    const { token } = await memberWithCustomer();
    fake.sessionCreateError = new Stripe.errors.StripeAPIError({ message: "stripe down" });
    const res = await api().post("/subscription/checkout").set(bearer(token));
    expect(res.status).toBe(503);
    expect(res.body.code).toBe("STRIPE_UNAVAILABLE");
  });

  it("recreates the Stripe customer when the stored one no longer exists", async () => {
    const { token, userId } = await registerUser();
    await prisma.user.update({ where: { id: userId }, data: { stripeCustomerId: "cus_deleted" } });
    fake.listErrors = [stripeError("No such customer: 'cus_deleted'", "resource_missing")];
    const res = await api().post("/subscription/checkout").set(bearer(token));
    expect(res.status).toBe(200);
    const create = fake.calls.find((c) => c.method === "customers.create");
    expect(create).toBeDefined();
    expect((create?.args[1] as any).idempotencyKey).not.toBe(`elite-customer:${userId}`);
    const saved = await prisma.user.findUniqueOrThrow({ where: { id: userId } });
    expect(saved.stripeCustomerId).not.toBe("cus_deleted");
    expect(fake.calls.find((c) => c.method === "checkout.sessions.create")?.args[0]).toMatchObject({ customer: saved.stripeCustomerId });
  });
});

describe("a Stripe subscription at another amount (e.g. $199) never grants Elite", () => {
  const OLD_PRICE = { unit_amount: 19900, currency: "mxn", recurring: { interval: "month", interval_count: 1 } };
  const oldPriceSub = (id: string, status: string, latestInvoice: unknown = null, extra: Record<string, unknown> = {}) => ({
    ...stripeSub(id, status, 1_700_000_000, latestInvoice),
    cancel_at_period_end: false,
    items: { data: [{ current_period_end: Math.floor((Date.now() + 30 * 86_400_000) / 1000), quantity: 1, price: OLD_PRICE }] },
    ...extra,
  });

  it("checkout.session.completed at $199: refunded and canceled now, no Elite", async () => {
    const { userId } = await memberWithCustomer();
    fake.subs.sub_old = oldPriceSub("sub_old", "active", paidInvoice("in_old", { type: "payment_intent", payment_intent: "pi_old" }));
    fake.customerSubs = [fake.subs.sub_old];
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    onTestFinished(() => warn.mockRestore());
    await sendEvent({
      type: "checkout.session.completed",
      data: { object: { id: "cs_old", object: "checkout.session", subscription: "sub_old", customer: "cus_test_1", metadata: { userId } } },
    }).expect(200);
    const refund = fake.calls.find((c) => c.method === "refunds.create");
    expect(refund?.args[0]).toMatchObject({ payment_intent: "pi_old" });
    expect(refund?.args[1]).toEqual({ idempotencyKey: "elite-price-refund:in_old" });
    expect(fake.calls.filter((c) => c.method === "subscriptions.cancel").map((c) => c.args[0])).toEqual(["sub_old"]);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: userId } })).subscriptionStatus).not.toBe("ACTIVE");
    expect(JSON.stringify(warn.mock.calls)).not.toContain("@");

    // A retried event refunds nothing twice: the subscription is already canceled.
    fake.calls = [];
    await sendEvent({
      type: "checkout.session.completed",
      data: { object: { id: "cs_old", object: "checkout.session", subscription: "sub_old", customer: "cus_test_1", metadata: { userId } } },
    }).expect(200);
    expect(methods()).not.toContain("refunds.create");
    expect(methods()).not.toContain("subscriptions.cancel");
  });

  it("an already refunded charge counts as done on retry, and the subscription is still canceled", async () => {
    const { token, userId } = await memberWithCustomer();
    fake.userId = userId;
    fake.subs.sub_test_1 = oldPriceSub("sub_test_1", "active", paidInvoice("in_old", { type: "charge", charge: "ch_old" }));
    fake.refundError = stripeError("Charge has already been refunded.", "charge_already_refunded");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    onTestFinished(() => warn.mockRestore());
    const res = await api().get("/subscription/confirm?session_id=cs_test_1").set(bearer(token));
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ isElite: false });
    expect(fake.calls.filter((c) => c.method === "subscriptions.cancel").map((c) => c.args[0])).toEqual(["sub_test_1"]);
  });

  it("a Stripe error while refunding answers 500 (Stripe redelivers) and does not cancel", async () => {
    const { userId } = await memberWithCustomer();
    fake.subs.sub_old = oldPriceSub("sub_old", "active", paidInvoice("in_old", { type: "payment_intent", payment_intent: "pi_old" }));
    fake.refundError = new Stripe.errors.StripeAPIError({ message: "stripe down" });
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    onTestFinished(() => error.mockRestore());
    const res = await sendEvent({
      type: "checkout.session.completed",
      data: { object: { id: "cs_old", object: "checkout.session", subscription: "sub_old", customer: "cus_test_1", metadata: { userId } } },
    });
    expect(res.status).toBe(500);
    expect(methods()).not.toContain("subscriptions.cancel");
    expect((await prisma.user.findUniqueOrThrow({ where: { id: userId } })).subscriptionStatus).not.toBe("ACTIVE");
  });

  it("the member's current subscription that already granted Elite stops renewing, keeps the paid period and is not refunded", async () => {
    const { userId } = await eliteMember();
    fake.subs.sub_test_1 = oldPriceSub("sub_test_1", "active", paidInvoice("in_paid", { type: "charge", charge: "ch_paid" }));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    onTestFinished(() => warn.mockRestore());
    await sendEvent({ type: "customer.subscription.updated", data: { object: { id: "sub_test_1", object: "subscription", status: "active" } } }).expect(200);
    const update = fake.calls.find((c) => c.method === "subscriptions.update");
    expect(update?.args).toEqual(["sub_test_1", { cancel_at_period_end: true }]);
    expect(methods()).not.toContain("refunds.create");
    expect(methods()).not.toContain("subscriptions.cancel");
    const user = await prisma.user.findUniqueOrThrow({ where: { id: userId } });
    expect(user).toMatchObject({ subscriptionStatus: "ACTIVE", subscriptionCancelAtPeriodEnd: true });
  });

  it("refuses to resume it, and a new checkout waits for the paid period to end", async () => {
    const { token } = await eliteMember();
    fake.subs.sub_test_1 = oldPriceSub("sub_test_1", "active", null, { cancel_at_period_end: true });
    const resume = await api().post("/subscription/resume").set(bearer(token));
    expect(resume.status).toBe(409);
    expect(resume.body.code).toBe("ELITE_OLD_PRICE");
    expect(methods()).not.toContain("subscriptions.update");
    const checkout = await api().post("/subscription/checkout").set(bearer(token));
    expect(checkout.status).toBe(409);
    expect(checkout.body.code).toBe("ELITE_OLD_PRICE");
    expect(methods()).not.toContain("checkout.sessions.create");
  });

  it("a checkout cancels and refunds a live $199 subscription of the customer that never granted Elite, then opens one at $230.84", async () => {
    const { token } = await memberWithCustomer();
    fake.subs.sub_stray = oldPriceSub("sub_stray", "active", paidInvoice("in_stray", { type: "charge", charge: "ch_stray" }));
    fake.customerSubs = [fake.subs.sub_stray];
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    onTestFinished(() => warn.mockRestore());
    const res = await api().post("/subscription/checkout").set(bearer(token));
    expect(res.status).toBe(200);
    expect(fake.calls.find((c) => c.method === "refunds.create")?.args[1]).toEqual({ idempotencyKey: "elite-price-refund:in_stray" });
    expect(fake.calls.filter((c) => c.method === "subscriptions.cancel").map((c) => c.args[0])).toEqual(["sub_stray"]);
    const create = fake.calls.find((c) => c.method === "checkout.sessions.create");
    expect((create?.args[0] as any).line_items[0].price_data.unit_amount).toBe(23084);
  });

  it("GET /member/elite applies the same rule", async () => {
    const { token, userId } = await memberWithCustomer();
    await prisma.user.update({ where: { id: userId }, data: { stripeSubscriptionId: "sub_test_1", subscriptionStatus: "PAST_DUE", subscriptionRenewsAt: new Date(Date.now() - 86_400_000) } });
    fake.subs.sub_test_1 = oldPriceSub("sub_test_1", "active", paidInvoice("in_x", { type: "charge", charge: "ch_x" }));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    onTestFinished(() => warn.mockRestore());
    const res = await api().get("/member/elite").set(bearer(token));
    expect(res.status).toBe(200);
    expect(res.body.isElite).toBe(false);
    expect(fake.calls.filter((c) => c.method === "subscriptions.cancel").map((c) => c.args[0])).toEqual(["sub_test_1"]);
  });
});
