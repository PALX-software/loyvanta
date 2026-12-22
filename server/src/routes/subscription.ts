import { Router } from "express";
import { AuthedRequest, requireRole } from "../middleware/auth";
import { prisma } from "../lib/prisma";
import Stripe from "stripe";
import {
  cancelStripeSubscription,
  ELITE_CURRENCY,
  ELITE_PRICE_MXN_CENTS,
  getStripe,
  isStripeConfigured,
  isStripeResourceMissing,
  isTerminalStripeStatus,
  toLocalSubscriptionStatus,
} from "../lib/stripe";

const router = Router();

// Window in which repeated checkouts of one member reuse the same Stripe idempotency key.
const CHECKOUT_IDEMPOTENCY_WINDOW_MS = 10 * 60 * 1000;
const STRIPE_UNAVAILABLE = "No pudimos verificar tu suscripción con Stripe. Intenta de nuevo en unos minutos.";
// Elite is a member subscription: retailer and admin tokens have no member account here.
router.use(requireRole("user"));

router.get("/", async (req: AuthedRequest, res) => {
  const user = await prisma.user.findUniqueOrThrow({ where: { id: req.userId } });
  res.json({
    status: user.subscriptionStatus,
    isElite: user.subscriptionStatus === "ACTIVE",
    renewsAt: user.subscriptionRenewsAt,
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

  // A second Checkout would open a second, separately billed subscription. The local
  // status can be stale (a lost webhook), so ask Stripe about the current subscription.
  if (user.stripeSubscriptionId) {
    let stripeStatus: string;
    try {
      stripeStatus = (await stripe.subscriptions.retrieve(user.stripeSubscriptionId)).status;
    } catch (err) {
      if (!isStripeResourceMissing(err)) {
        // Fail closed: without Stripe's answer we cannot rule out a live subscription.
        return res.status(503).json({ error: STRIPE_UNAVAILABLE });
      }
      stripeStatus = "canceled";
    }

    const local = toLocalSubscriptionStatus(stripeStatus);
    if (local === "ACTIVE") {
      if (user.subscriptionStatus !== "ACTIVE") {
        await prisma.user.update({ where: { id: user.id }, data: { subscriptionStatus: "ACTIVE" } });
      }
      return res.status(409).json({ error: "Ya tienes Loyvanta Elite activo." });
    }

    if (!isTerminalStripeStatus(stripeStatus)) {
      // past_due, unpaid, incomplete or paused: the old subscription can still retry or
      // collect charges, so cancel it before opening a new one. Elite is already off
      // locally for these statuses, and there is no billing portal to fix the card.
      try {
        await cancelStripeSubscription(stripe, user.stripeSubscriptionId);
      } catch {
        if (user.subscriptionStatus !== local) {
          await prisma.user.update({ where: { id: user.id }, data: { subscriptionStatus: local } });
        }
        return res.status(503).json({ error: STRIPE_UNAVAILABLE });
      }
    }
    if (user.subscriptionStatus !== "CANCELED") {
      await prisma.user.update({ where: { id: user.id }, data: { subscriptionStatus: "CANCELED" } });
    }
  } else if (user.subscriptionStatus === "ACTIVE") {
    // Cannot be verified with Stripe; keep refusing rather than risk a double charge.
    return res.status(409).json({ error: "Ya tienes Loyvanta Elite activo." });
  }

  let customerId = user.stripeCustomerId;
  if (!customerId) {
    // Same key for concurrent first checkouts, so they share one Stripe customer.
    const customer = await stripe.customers.create(
      {
        email: user.email,
        name: user.name,
        metadata: { userId: user.id },
      },
      { idempotencyKey: `elite-customer:${user.id}` }
    );
    customerId = customer.id;
    await prisma.user.update({ where: { id: user.id }, data: { stripeCustomerId: customerId } });
  }

  // Never hand out two payable Checkouts: reuse the member's open Elite session if
  // there is one, and give concurrent creates the same idempotency key so Stripe
  // returns a single session for them.
  let openSessions: Stripe.ApiList<Stripe.Checkout.Session>;
  try {
    openSessions = await stripe.checkout.sessions.list({ customer: customerId, status: "open", limit: 10 });
  } catch {
    return res.status(503).json({ error: STRIPE_UNAVAILABLE });
  }
  const reusable = openSessions.data.find((s) => s.mode === "subscription" && s.metadata?.userId === user.id && s.url);
  if (reusable) {
    return res.json({ url: reusable.url });
  }

  const clientUrl = process.env.CLIENT_URL || "http://localhost:3000";
  const session = await stripe.checkout.sessions.create({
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

  const session = await stripe.checkout.sessions.retrieve(sessionId);
  if (session.metadata?.userId !== req.userId) {
    return res.status(403).json({ error: "Esta sesión no te pertenece" });
  }

  if (session.payment_status === "paid" && session.subscription) {
    // A paid session stays "paid" after the subscription is canceled, so check the
    // subscription itself before (re)activating Elite.
    const subscriptionId = typeof session.subscription === "string" ? session.subscription : session.subscription.id;
    const subscription = await stripe.subscriptions.retrieve(subscriptionId);
    if (toLocalSubscriptionStatus(subscription.status) === "ACTIVE") {
      await prisma.user.update({
        where: { id: req.userId },
        data: {
          subscriptionStatus: "ACTIVE",
          stripeSubscriptionId: subscriptionId,
        },
      });
    }
  }

  const user = await prisma.user.findUniqueOrThrow({ where: { id: req.userId as string } });
  res.json({ status: user.subscriptionStatus, isElite: user.subscriptionStatus === "ACTIVE" });
});

router.post("/cancel", async (req: AuthedRequest, res) => {
  const stripe = getStripe();
  const user = await prisma.user.findUniqueOrThrow({ where: { id: req.userId } });

  if (!stripe || !user.stripeSubscriptionId) {
    return res.status(400).json({ error: "No hay una suscripción activa para cancelar." });
  }

  // Already canceled in Stripe (e.g. the deleted webhook was lost) counts as canceled.
  await cancelStripeSubscription(stripe, user.stripeSubscriptionId);
  await prisma.user.update({ where: { id: user.id }, data: { subscriptionStatus: "CANCELED" } });

  res.json({ status: "CANCELED" });
});

export default router;
