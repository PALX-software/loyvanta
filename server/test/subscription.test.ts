import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "../src/lib/prisma";
import { api, bearer, registerUser, resetDb } from "./helpers";

// Minimal fake Stripe client: one paid Checkout session whose subscription status
// each test controls.
const fake = vi.hoisted(() => ({ userId: "", subscriptionStatus: "active" }));
vi.mock("../src/lib/stripe", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/lib/stripe")>();
  const client = {
    checkout: {
      sessions: {
        retrieve: async (id: string) => ({
          id, payment_status: "paid", subscription: "sub_test_1", metadata: { userId: fake.userId },
        }),
      },
    },
    subscriptions: {
      retrieve: async (id: string) => ({ id, status: fake.subscriptionStatus }),
    },
  };
  return { ...actual, getStripe: () => client, isStripeConfigured: () => true };
});

beforeEach(resetDb);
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
