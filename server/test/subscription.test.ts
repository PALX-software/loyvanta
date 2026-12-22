import Stripe from "stripe";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "../src/lib/prisma";
import { api, bearer, createAdmin, createRetailer, createStore, registerUser, resetDb } from "./helpers";

const WEBHOOK_SECRET = "whsec_test_only_not_a_real_secret";

// Minimal fake Stripe client: one paid Checkout session whose subscription status
// each test controls, plus recorders for the calls that would reach Stripe. Webhook
// signatures are checked with the real Stripe library, offline.
const fake = vi.hoisted(() => ({
  userId: "",
  subscriptionStatus: "active",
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
      },
    },
    subscriptions: {
      retrieve: async (id: string) => ({ id, status: fake.subscriptionStatus }),
      cancel: record("subscriptions.cancel", (id: string) => ({ id, status: "canceled" })),
    },
    webhooks: new RealStripe("sk_test_offline_only").webhooks,
  };
  return { ...actual, getStripe: () => client, isStripeConfigured: () => true };
});

beforeEach(async () => {
  await resetDb();
  fake.calls = [];
  process.env.STRIPE_WEBHOOK_SECRET = WEBHOOK_SECRET;
});
afterAll(() => prisma.$disconnect());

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
    expect(fake.calls.map((c) => c.method)).toEqual(["customers.create", "checkout.sessions.create"]);
    expect(fake.calls[0].args[0]).toMatchObject({ email: "ana@test.com", metadata: { userId } });
    const session = fake.calls[1].args[0] as any;
    expect(session).toMatchObject({ mode: "subscription", customer: "cus_test_1", metadata: { userId } });
    expect(session.line_items[0].price_data).toMatchObject({ currency: "mxn", unit_amount: 19900, recurring: { interval: "month" } });
    expect((await prisma.user.findUniqueOrThrow({ where: { id: userId } })).stripeCustomerId).toBe("cus_test_1");

    fake.calls = [];
    await api().post("/subscription/checkout").set(bearer(token)).expect(200);
    expect(fake.calls.map((c) => c.method)).toEqual(["checkout.sessions.create"]);
  });

  it("refuses a second subscription for a member who is already Elite", async () => {
    const { token } = await eliteMember();
    const res = await api().post("/subscription/checkout").set(bearer(token));
    expect(res.status).toBe(409);
    expect(fake.calls).toEqual([]);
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

  it("answers 400 when the member has no subscription", async () => {
    const { token } = await registerUser();
    expect((await api().post("/subscription/cancel").set(bearer(token))).status).toBe(400);
    expect(fake.calls).toEqual([]);
  });
});
