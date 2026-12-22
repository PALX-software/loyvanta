import Stripe from "stripe";
import { afterAll, beforeAll, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { prisma } from "../src/lib/prisma";
import { api, bearer, createAdmin, createRetailer, createStore, registerUser, resetDb } from "./helpers";

const WEBHOOK_SECRET = "whsec_test_only_not_a_real_secret";

// Minimal fake Stripe client: one paid Checkout session whose subscription status
// each test controls, plus recorders for the calls that would reach Stripe. Webhook
// signatures are checked with the real Stripe library, offline.
const fake = vi.hoisted(() => ({
  userId: "",
  subscriptionStatus: "active",
  // When set, the matching Stripe call throws this instead of answering.
  retrieveError: null as unknown,
  cancelError: null as unknown,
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
  const client = {
    customers: { create: record("customers.create", () => ({ id: "cus_test_1" })) },
    checkout: {
      sessions: {
        create: record("checkout.sessions.create", () => ({ id: "cs_test_new", url: "https://checkout.stripe.test/cs_test_new" })),
        retrieve: async (id: string) => ({
          id, payment_status: "paid", subscription: "sub_test_1", metadata: { userId: fake.userId },
        }),
        list: record("checkout.sessions.list", () => ({ data: fake.openSessions })),
      },
    },
    subscriptions: {
      retrieve: record("subscriptions.retrieve", (id: string) => {
        if (fake.retrieveError) throw fake.retrieveError;
        return { id, status: fake.subscriptionStatus };
      }),
      cancel: record("subscriptions.cancel", (id: string) => {
        if (fake.cancelError) throw fake.cancelError;
        return { id, status: "canceled" };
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
  fake.retrieveError = null;
  fake.cancelError = null;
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
      expect(res.body).toEqual({ status: "CANCELED", isElite: false });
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
    data: { subscriptionStatus: "ACTIVE", stripeSubscriptionId: subscriptionId, stripeCustomerId: `cus_${subscriptionId}` },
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

    const pastDue = await sendEvent({
      type: "customer.subscription.updated",
      data: { object: { id: "sub_test_1", object: "subscription", status: "past_due", items: { data: [{ current_period_end: periodEnd }] } } },
    });
    expect(pastDue.status).toBe(200);
    expect(pastDue.body).toEqual({ received: true });
    const saved = await prisma.user.findUniqueOrThrow({ where: { id: ana.userId } });
    expect(saved.subscriptionStatus).toBe("PAST_DUE");
    expect(saved.subscriptionRenewsAt?.getTime()).toBe(periodEnd * 1000);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: luis.userId } })).subscriptionStatus).toBe("ACTIVE");

    await sendEvent({ type: "customer.subscription.updated", data: { object: { id: "sub_test_1", status: "active", items: { data: [] } } } }).expect(200);
    expect((await api().get("/subscription").set(bearer(ana.token))).body).toMatchObject({ status: "ACTIVE", isElite: true });

    await sendEvent({ type: "customer.subscription.updated", data: { object: { id: "sub_test_1", status: "unpaid", items: { data: [] } } } }).expect(200);
    expect((await api().get("/subscription").set(bearer(ana.token))).body).toMatchObject({ status: "CANCELED", isElite: false });
  });

  it("customer.subscription.updated treats trialing as Elite, like /confirm does", async () => {
    const { token } = await eliteMember();
    await sendEvent({ type: "customer.subscription.updated", data: { object: { id: "sub_test_1", status: "trialing", items: { data: [] } } } }).expect(200);
    expect((await api().get("/subscription").set(bearer(token))).body).toMatchObject({ status: "ACTIVE", isElite: true });
  });

  it("customer.subscription.deleted cancels Elite and stops the 2x on purchases", async () => {
    const { userId, token } = await eliteMember();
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
    expect(res.body).toEqual({ status: "NONE", isElite: false, renewsAt: null, priceMxn: 199, configured: true });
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
    expect(res.body).toEqual({ url: "https://checkout.stripe.test/cs_test_new" });
    expect(methods()).toEqual(["customers.create", "checkout.sessions.list", "checkout.sessions.create"]);
    expect(fake.calls[0].args[0]).toMatchObject({ email: "ana@test.com", metadata: { userId } });
    expect(fake.calls[0].args[1]).toEqual({ idempotencyKey: `elite-customer:${userId}` });
    expect(fake.calls[1].args[0]).toMatchObject({ customer: "cus_test_1", status: "open" });
    const session = fake.calls[2].args[0] as any;
    expect(session).toMatchObject({ mode: "subscription", customer: "cus_test_1", metadata: { userId } });
    expect(session.line_items[0].price_data).toMatchObject({ currency: "mxn", unit_amount: 19900, recurring: { interval: "month" } });
    expect((await prisma.user.findUniqueOrThrow({ where: { id: userId } })).stripeCustomerId).toBe("cus_test_1");

    fake.calls = [];
    await api().post("/subscription/checkout").set(bearer(token)).expect(200);
    expect(methods()).toEqual(["checkout.sessions.list", "checkout.sessions.create"]);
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
    expect(res.body).toEqual({ url: "https://checkout.stripe.test/cs_test_new" });
    expect(methods()).toEqual(["subscriptions.retrieve", "checkout.sessions.list", "checkout.sessions.create"]);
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
      expect(methods()).toEqual(["subscriptions.retrieve", "subscriptions.cancel", "checkout.sessions.list", "checkout.sessions.create"]);
      expect(fake.calls[1].args[0]).toBe("sub_test_1");
      expect((await prisma.user.findUniqueOrThrow({ where: { id: userId } })).subscriptionStatus).toBe("CANCELED");
    }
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
      { id: "cs_other", mode: "subscription", url: "https://checkout.stripe.test/cs_other", metadata: { userId: "someone-else" } },
      { id: "cs_open", mode: "subscription", url: "https://checkout.stripe.test/cs_open", metadata: { userId } },
    ];
    const res = await api().post("/subscription/checkout").set(bearer(token));
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ url: "https://checkout.stripe.test/cs_open" });
    expect(methods()).toEqual(["checkout.sessions.list"]);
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
    expect(keys[0]).toMatch(new RegExp(`^elite-checkout:${userId}:cus_test_1:none:\\d+$`));
    expect(keys[1]).toBe(keys[0]);
  });
});

describe("POST /subscription/cancel", () => {
  it("cancels the member's own subscription in Stripe and locally", async () => {
    const { token, userId } = await eliteMember();
    const res = await api().post("/subscription/cancel").set(bearer(token));
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: "CANCELED" });
    expect(fake.calls).toEqual([{ method: "subscriptions.cancel", args: ["sub_test_1"] }]);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: userId } })).subscriptionStatus).toBe("CANCELED");
  });

  it("treats a subscription already canceled in Stripe as canceled instead of failing", async () => {
    const { token, userId } = await eliteMember();
    fake.cancelError = stripeError("No such subscription: 'sub_test_1'", "resource_missing");
    fake.subscriptionStatus = "canceled";
    const res = await api().post("/subscription/cancel").set(bearer(token));
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: "CANCELED" });
    expect((await prisma.user.findUniqueOrThrow({ where: { id: userId } })).subscriptionStatus).toBe("CANCELED");
  });

  it("does not mark Elite canceled when Stripe refuses to cancel a subscription that is still active", async () => {
    const { token, userId } = await eliteMember();
    fake.cancelError = stripeError("Something else went wrong");
    fake.subscriptionStatus = "active";
    expect((await api().post("/subscription/cancel").set(bearer(token))).status).toBeGreaterThanOrEqual(500);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: userId } })).subscriptionStatus).toBe("ACTIVE");
  });

  it("answers 400 when the member has no subscription", async () => {
    const { token } = await registerUser();
    expect((await api().post("/subscription/cancel").set(bearer(token))).status).toBe(400);
    expect(fake.calls).toEqual([]);
  });
});
