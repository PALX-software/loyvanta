import Stripe from "stripe";
import { prisma } from "./prisma";
import {
  ELITE_CURRENCY,
  ELITE_PRICE_MXN_CENTS,
  getStripe,
  isStripeResourceMissing,
  isLiveStripeStatus,
  isTerminalStripeStatus,
  stripePeriodEnd,
  stripeUnavailableBody,
  toLocalSubscriptionStatus,
} from "./stripe";
import { listCustomerSubscriptions, retireBillableSubscription } from "./eliteBilling";
import { setStripeCustomer, updateStripeUser } from "./subscriptions";

// Window in which repeated checkouts of one member reuse the same Stripe idempotency key.
const CHECKOUT_IDEMPOTENCY_WINDOW_MS = 10 * 60 * 1000;
const STRIPE_UNAVAILABLE = "No pudimos verificar tu suscripción con Stripe. Intenta de nuevo en unos minutos.";
export const ALREADY_ELITE = "Ya tienes Loyvanta Elite activo.";
const PENDING_CANCEL = "Tu Elite sigue activo hasta el fin del periodo pagado. Usa Reanudar para conservarlo.";
export const PAYMENT_SETTLING = "Tu último pago ya se registró y tu suscripción se está actualizando. Intenta de nuevo en unos minutos.";

export type CheckoutResult = { status: number; body: Record<string, unknown>; sessionId?: string };
const reply = (status: number, body: Record<string, unknown>, sessionId?: string): CheckoutResult => ({ status, body, sessionId });

// Stripe Checkout for Elite. Called after the member's open-subscription slot was claimed
// (see lib/eliteCheckout.ts), so another provider's subscription is never open here.
// A Checkout session can be paid for this long, like a pending Mercado Pago checkout
// (PENDING_CHECKOUT_TTL_MS); Stripe accepts 30 minutes to 24 hours.
const CHECKOUT_SESSION_TTL_S = 60 * 60;

// attemptId: our pending Subscription row for this checkout. It is part of the idempotency
// key, so a checkout started after the member abandoned (and we expired) the previous
// session gets a new session instead of Stripe replaying the expired one.
export async function runStripeCheckout(userId: string, attemptId?: string): Promise<CheckoutResult> {
  const stripe = getStripe();
  if (!stripe) {
    return reply(503, {
      error: "Stripe no está configurado. Agrega STRIPE_SECRET_KEY en server/.env para activar los cobros.",
    });
  }

  const user = await prisma.user.findUniqueOrThrow({ where: { id: userId } });

  // The member already has a live subscription: save it (with its pending cancellation
  // and paid-through date) and refuse a second one. A pending cancellation points the
  // member to Reanudar instead.
  const refuseLive = async (userId: string, sub: Stripe.Subscription) => {
    const cancelPending = Boolean(sub.cancel_at_period_end);
    const periodEnd = stripePeriodEnd(sub);
    await updateStripeUser({
      where: { id: userId },
      data: {
        subscriptionStatus: "ACTIVE",
        stripeSubscriptionId: sub.id,
        subscriptionCancelAtPeriodEnd: cancelPending,
        ...(periodEnd ? { subscriptionRenewsAt: periodEnd } : {}),
      },
    }, sub.id);
    return cancelPending
      ? reply(409, { error: PENDING_CANCEL, code: "ELITE_CANCEL_PENDING" })
      : reply(409, { error: ALREADY_ELITE });
  };

  // A second Checkout would open a second, separately billed subscription. The local
  // status can be stale (a lost webhook), so ask Stripe about the current subscription.
  if (user.stripeSubscriptionId) {
    let stripeStatus: string;
    let stored: Stripe.Subscription | null = null;
    try {
      stored = await stripe.subscriptions.retrieve(user.stripeSubscriptionId);
      stripeStatus = stored.status;
    } catch (err) {
      if (!isStripeResourceMissing(err)) {
        // Fail closed: without Stripe's answer we cannot rule out a live subscription.
        return reply(503, stripeUnavailableBody(STRIPE_UNAVAILABLE));
      }
      stripeStatus = "canceled";
    }

    const local = toLocalSubscriptionStatus(stripeStatus);
    if (local === "ACTIVE" && stored) {
      return refuseLive(user.id, stored);
    }

    if (!isTerminalStripeStatus(stripeStatus)) {
      // past_due, unpaid, incomplete or paused: the old subscription can still retry or
      // collect charges, so cancel it before opening a new one. Elite is already off
      // locally for these statuses, and there is no billing portal to fix the card.
      let result;
      try {
        result = await retireBillableSubscription(stripe, user.stripeSubscriptionId);
      } catch {
        result = null;
      }
      if (result === "live" && stored) {
        return refuseLive(user.id, await stripe.subscriptions.retrieve(stored.id).catch(() => stored as Stripe.Subscription));
      }
      if (result !== "canceled") {
        const status = result === "live" ? "ACTIVE" : local;
        if (user.subscriptionStatus !== status) {
          await updateStripeUser({ where: { id: user.id }, data: { subscriptionStatus: status } }, user.stripeSubscriptionId);
        }
        if (result === null) return reply(503, stripeUnavailableBody(STRIPE_UNAVAILABLE));
        return reply(409, { error: result === "live" ? ALREADY_ELITE : PAYMENT_SETTLING });
      }
    }
    if (user.subscriptionStatus !== "CANCELED" || user.subscriptionCancelAtPeriodEnd) {
      await updateStripeUser({
        where: { id: user.id },
        data: { subscriptionStatus: "CANCELED", subscriptionCancelAtPeriodEnd: false },
      }, user.stripeSubscriptionId);
    }
  } else if (user.subscriptionStatus === "ACTIVE") {
    // Cannot be verified with Stripe; keep refusing rather than risk a double charge.
    return reply(409, { error: ALREADY_ELITE });
  }

  // Stripe, not the local row, is the source of truth: a paid subscription whose webhook
  // and /confirm were both lost is not stored locally but still bills the member.
  const createCustomer = async (replaces?: string) => {
    // Same key for concurrent first checkouts, so they share one Stripe customer. A
    // replacement gets its own key, or Stripe would replay the deleted customer.
    const customer = await stripe.customers.create(
      { email: user.email, name: user.name, metadata: { userId: user.id } },
      { idempotencyKey: replaces ? `elite-customer:${user.id}:replaces:${replaces}` : `elite-customer:${user.id}` }
    );
    await setStripeCustomer(user.id, customer.id);
    return customer.id;
  };

  let customerId: string;
  let customerSubs: Stripe.Subscription[];
  try {
    customerId = user.stripeCustomerId ?? (await createCustomer());
    try {
      customerSubs = (await listCustomerSubscriptions(stripe, customerId)).data;
    } catch (err) {
      if (!isStripeResourceMissing(err)) throw err;
      // The stored customer was deleted in Stripe: it has no subscriptions left to bill.
      customerId = await createCustomer(customerId);
      customerSubs = (await listCustomerSubscriptions(stripe, customerId)).data;
    }
  } catch {
    return reply(503, stripeUnavailableBody());
  }

  const live = customerSubs.find((s) => isLiveStripeStatus(s.status));
  if (live) {
    return refuseLive(user.id, live);
  }

  for (const billable of customerSubs.filter((s) => !isTerminalStripeStatus(s.status))) {
    let result;
    try {
      result = await retireBillableSubscription(stripe, billable.id);
    } catch {
      return reply(503, stripeUnavailableBody(STRIPE_UNAVAILABLE));
    }
    if (result === "live") {
      return refuseLive(user.id, await stripe.subscriptions.retrieve(billable.id).catch(() => billable));
    }
    if (result === "payment_settling") {
      return reply(409, { error: PAYMENT_SETTLING });
    }
  }

  // Never hand out two payable Checkouts: reuse the member's open Elite session if
  // there is one, and give concurrent creates the same idempotency key so Stripe
  // returns a single session for them.
  let openSessions: Stripe.ApiList<Stripe.Checkout.Session>;
  try {
    openSessions = await stripe.checkout.sessions.list({ customer: customerId, status: "open", limit: 10 });
  } catch {
    return reply(503, stripeUnavailableBody());
  }
  const reusable = openSessions.data.find((s) => s.mode === "subscription" && s.metadata?.userId === user.id && s.url);
  if (reusable) {
    return reply(200, { url: reusable.url }, reusable.id);
  }

  const clientUrl = process.env.CLIENT_URL || "http://localhost:3000";
  let session: Stripe.Checkout.Session;
  try {
    session = await stripe.checkout.sessions.create({
    mode: "subscription",
    customer: customerId,
    line_items: [
      {
        price_data: {
          currency: ELITE_CURRENCY,
          product_data: {
            name: "Loyvanta Elite",
            description: "El doble de puntos en cada compra registrada en locales participantes.",
          },
          unit_amount: ELITE_PRICE_MXN_CENTS,
          recurring: { interval: "month" },
        },
        quantity: 1,
      },
    ],
    success_url: `${clientUrl}/miembro/dashboard/elite?success=true&session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: `${clientUrl}/miembro/dashboard/elite?canceled=true`,
    metadata: { userId: user.id },
    expires_at: Math.floor(Date.now() / 1000) + CHECKOUT_SESSION_TTL_S,
  }, {
    // The previous subscription id is part of the key so a renewal right after a
    // completed or canceled Checkout does not replay that old session.
    idempotencyKey: [
      "elite-checkout",
      user.id,
      customerId,
      user.stripeSubscriptionId ?? "none",
      attemptId ?? "none",
      Math.floor(Date.now() / CHECKOUT_IDEMPOTENCY_WINDOW_MS),
    ].join(":"),
  });
  } catch {
    return reply(503, stripeUnavailableBody());
  }

  return reply(200, { url: session.url }, session.id);
}

