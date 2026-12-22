import { Router } from "express";
import { AuthedRequest, requireRole } from "../middleware/auth";
import { prisma } from "../lib/prisma";
import { isEliteNow } from "../lib/elite";
import Stripe from "stripe";
import {
  cancelStripeSubscription,
  ELITE_CURRENCY,
  ELITE_PRICE_MXN_CENTS,
  getStripe,
  isStripeConfigured,
  isStripeResourceMissing,
  isLiveStripeStatus,
  isTerminalStripeStatus,
  stripePeriodEnd,
  stripeUnavailableBody,
  toLocalSubscriptionStatus,
} from "../lib/stripe";
import { currentSubscription, listCustomerSubscriptions, retireBillableSubscription, syncCheckoutSubscription } from "../lib/eliteBilling";

const router = Router();

// Window in which repeated checkouts of one member reuse the same Stripe idempotency key.
const CHECKOUT_IDEMPOTENCY_WINDOW_MS = 10 * 60 * 1000;
const STRIPE_UNAVAILABLE = "No pudimos verificar tu suscripción con Stripe. Intenta de nuevo en unos minutos.";
const ALREADY_ELITE = "Ya tienes Loyvanta Elite activo.";
const PENDING_CANCEL = "Tu Elite sigue activo hasta el fin del periodo pagado. Usa Reanudar para conservarlo.";
const PAYMENT_SETTLING = "Tu último pago ya se registró y tu suscripción se está actualizando. Intenta de nuevo en unos minutos.";
// Elite is a member subscription: retailer and admin tokens have no member account here.
router.use(requireRole("user"));

router.get("/", async (req: AuthedRequest, res) => {
  const user = await prisma.user.findUniqueOrThrow({ where: { id: req.userId } });
  const isElite = isEliteNow(user);
  // A pending cancellation whose paid period already ended is over, even if Stripe's
  // final webhook has not arrived yet.
  const lapsed = user.subscriptionStatus === "ACTIVE" && !isElite;
  res.json({
    status: lapsed ? "CANCELED" : user.subscriptionStatus,
    isElite,
    renewsAt: user.subscriptionRenewsAt,
    // When true, Elite ends at renewsAt instead of renewing (the member canceled).
    cancelAtPeriodEnd: isElite && user.subscriptionCancelAtPeriodEnd,
    priceMxn: ELITE_PRICE_MXN_CENTS / 100,
    configured: isStripeConfigured(),
  });
});

router.post("/checkout", async (req: AuthedRequest, res) => {
  const stripe = getStripe();
  if (!stripe) {
    return res.status(503).json({
      error: "Stripe no está configurado. Agrega STRIPE_SECRET_KEY en server/.env para activar los cobros.",
    });
  }

  const user = await prisma.user.findUniqueOrThrow({ where: { id: req.userId } });

  // The member already has a live subscription: save it (with its pending cancellation
  // and paid-through date) and refuse a second one. A pending cancellation points the
  // member to Reanudar instead.
  const refuseLive = async (userId: string, sub: Stripe.Subscription) => {
    const cancelPending = Boolean(sub.cancel_at_period_end);
    const periodEnd = stripePeriodEnd(sub);
    await prisma.user.update({
      where: { id: userId },
      data: {
        subscriptionStatus: "ACTIVE",
        stripeSubscriptionId: sub.id,
        subscriptionCancelAtPeriodEnd: cancelPending,
        ...(periodEnd ? { subscriptionRenewsAt: periodEnd } : {}),
      },
    });
    return cancelPending
      ? res.status(409).json({ error: PENDING_CANCEL, code: "ELITE_CANCEL_PENDING" })
      : res.status(409).json({ error: ALREADY_ELITE });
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
        return res.status(503).json(stripeUnavailableBody(STRIPE_UNAVAILABLE));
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
          await prisma.user.update({ where: { id: user.id }, data: { subscriptionStatus: status } });
        }
        if (result === null) return res.status(503).json(stripeUnavailableBody(STRIPE_UNAVAILABLE));
        return res.status(409).json({ error: result === "live" ? ALREADY_ELITE : PAYMENT_SETTLING });
      }
    }
    if (user.subscriptionStatus !== "CANCELED" || user.subscriptionCancelAtPeriodEnd) {
      await prisma.user.update({
        where: { id: user.id },
        data: { subscriptionStatus: "CANCELED", subscriptionCancelAtPeriodEnd: false },
      });
    }
  } else if (user.subscriptionStatus === "ACTIVE") {
    // Cannot be verified with Stripe; keep refusing rather than risk a double charge.
    return res.status(409).json({ error: ALREADY_ELITE });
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
    await prisma.user.update({ where: { id: user.id }, data: { stripeCustomerId: customer.id } });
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
    return res.status(503).json(stripeUnavailableBody());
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
      return res.status(503).json(stripeUnavailableBody(STRIPE_UNAVAILABLE));
    }
    if (result === "live") {
      return refuseLive(user.id, await stripe.subscriptions.retrieve(billable.id).catch(() => billable));
    }
    if (result === "payment_settling") {
      return res.status(409).json({ error: PAYMENT_SETTLING });
    }
  }

  // Never hand out two payable Checkouts: reuse the member's open Elite session if
  // there is one, and give concurrent creates the same idempotency key so Stripe
  // returns a single session for them.
  let openSessions: Stripe.ApiList<Stripe.Checkout.Session>;
  try {
    openSessions = await stripe.checkout.sessions.list({ customer: customerId, status: "open", limit: 10 });
  } catch {
    return res.status(503).json(stripeUnavailableBody());
  }
  const reusable = openSessions.data.find((s) => s.mode === "subscription" && s.metadata?.userId === user.id && s.url);
  if (reusable) {
    return res.json({ url: reusable.url });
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
            description: "Beneficios premium instantáneos: duplicación de puntos, acceso VIP y más.",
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
  }, {
    // The previous subscription id is part of the key so a renewal right after a
    // completed or canceled Checkout does not replay that old session.
    idempotencyKey: [
      "elite-checkout",
      user.id,
      customerId,
      user.stripeSubscriptionId ?? "none",
      Math.floor(Date.now() / CHECKOUT_IDEMPOTENCY_WINDOW_MS),
    ].join(":"),
  });
  } catch {
    return res.status(503).json(stripeUnavailableBody());
  }

  res.json({ url: session.url });
});

// Fallback confirmation for local dev without the Stripe CLI / webhook forwarding:
// verifies the session directly with Stripe right after the success redirect.
router.get("/confirm", async (req: AuthedRequest, res) => {
  const stripe = getStripe();
  const sessionId = typeof req.query.session_id === "string" ? req.query.session_id : undefined;
  if (!stripe || !sessionId) {
    return res.status(400).json({ error: "Falta session_id" });
  }

  let session: Stripe.Checkout.Session;
  try {
    session = await stripe.checkout.sessions.retrieve(sessionId);
  } catch (err) {
    if (isStripeResourceMissing(err)) return res.status(404).json({ error: "No encontramos esa sesión de pago" });
    return res.status(503).json(stripeUnavailableBody());
  }
  if (session.metadata?.userId !== req.userId) {
    return res.status(403).json({ error: "Esta sesión no te pertenece" });
  }

  if (session.payment_status === "paid" && session.subscription) {
    // A paid session stays "paid" after the subscription is canceled, so the subscription's
    // current status decides; a second live subscription of the member is not overwritten.
    const subscriptionId = typeof session.subscription === "string" ? session.subscription : session.subscription.id;
    try {
      await syncCheckoutSubscription(stripe, req.userId as string, subscriptionId);
    } catch {
      return res.status(503).json(stripeUnavailableBody());
    }
  }

  const user = await prisma.user.findUniqueOrThrow({ where: { id: req.userId as string } });
  res.json({ status: user.subscriptionStatus, isElite: isEliteNow(user) });
});

// Canceling keeps Elite until the end of the period the member already paid for: Stripe
// stops renewing (cancel_at_period_end) and customer.subscription.deleted ends Elite.
router.post("/cancel", async (req: AuthedRequest, res) => {
  const stripe = getStripe();
  const user = await prisma.user.findUniqueOrThrow({ where: { id: req.userId } });

  if (!stripe || !user.stripeSubscriptionId) {
    return res.status(400).json({ error: "No hay una suscripción activa para cancelar." });
  }

  let current: Stripe.Subscription | null;
  try {
    current = await currentSubscription(stripe, user.stripeSubscriptionId);
  } catch {
    return res.status(503).json(stripeUnavailableBody());
  }

  if (!current || !isLiveStripeStatus(current.status)) {
    // Not billing a paid period (already canceled, past_due, unpaid…): nothing left to keep.
    // Stop any remaining charge attempts now; "already canceled" counts as canceled.
    if (current && !isTerminalStripeStatus(current.status)) {
      try {
        await cancelStripeSubscription(stripe, current.id);
      } catch {
        return res.status(503).json(stripeUnavailableBody());
      }
    }
    await prisma.user.update({
      where: { id: user.id },
      data: { subscriptionStatus: "CANCELED", subscriptionCancelAtPeriodEnd: false },
    });
    return res.json({ status: "CANCELED", cancelAtPeriodEnd: false, activeUntil: null });
  }

  let updated: Stripe.Subscription;
  try {
    updated = current.cancel_at_period_end
      ? current
      : await stripe.subscriptions.update(current.id, { cancel_at_period_end: true });
  } catch {
    return res.status(503).json(stripeUnavailableBody());
  }
  const activeUntil = stripePeriodEnd(updated) ?? user.subscriptionRenewsAt ?? null;
  await prisma.user.update({
    where: { id: user.id },
    data: {
      subscriptionStatus: "ACTIVE",
      subscriptionCancelAtPeriodEnd: true,
      ...(activeUntil ? { subscriptionRenewsAt: activeUntil } : {}),
    },
  });
  res.json({ status: "ACTIVE", cancelAtPeriodEnd: true, activeUntil });
});

// Undoes a pending cancellation before the paid period ends; Elite then renews as usual.
router.post("/resume", async (req: AuthedRequest, res) => {
  const stripe = getStripe();
  const user = await prisma.user.findUniqueOrThrow({ where: { id: req.userId } });
  if (!stripe || !user.stripeSubscriptionId) {
    return res.status(400).json({ error: "No hay una suscripción para reanudar." });
  }

  let current: Stripe.Subscription | null;
  try {
    current = await currentSubscription(stripe, user.stripeSubscriptionId);
  } catch {
    return res.status(503).json(stripeUnavailableBody());
  }
  if (!current || !isLiveStripeStatus(current.status)) {
    await prisma.user.update({
      where: { id: user.id },
      data: { subscriptionStatus: toLocalSubscriptionStatus(current?.status ?? "canceled"), subscriptionCancelAtPeriodEnd: false },
    });
    return res.status(409).json({ error: "Tu suscripción ya terminó. Suscríbete de nuevo para recuperar Elite." });
  }

  let updated: Stripe.Subscription;
  try {
    updated = current.cancel_at_period_end
      ? await stripe.subscriptions.update(current.id, { cancel_at_period_end: false })
      : current;
  } catch {
    return res.status(503).json(stripeUnavailableBody());
  }
  const renewsAt = stripePeriodEnd(updated) ?? user.subscriptionRenewsAt ?? null;
  await prisma.user.update({
    where: { id: user.id },
    data: { subscriptionStatus: "ACTIVE", subscriptionCancelAtPeriodEnd: false, ...(renewsAt ? { subscriptionRenewsAt: renewsAt } : {}) },
  });
  res.json({ status: "ACTIVE", cancelAtPeriodEnd: false, renewsAt });
});

export default router;
