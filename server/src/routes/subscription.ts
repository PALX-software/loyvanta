import { Router } from "express";
import { AuthedRequest, requireRole } from "../middleware/auth";
import { prisma } from "../lib/prisma";
import { ELITE_CURRENCY, ELITE_PRICE_MXN_CENTS, getStripe, isStripeConfigured } from "../lib/stripe";

const router = Router();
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
  // A second Checkout would open a second, separately billed subscription.
  if (user.subscriptionStatus === "ACTIVE") {
    return res.status(409).json({ error: "Ya tienes Loyvanta Elite activo." });
  }

  let customerId = user.stripeCustomerId;
  if (!customerId) {
    const customer = await stripe.customers.create({
      email: user.email,
      name: user.name,
      metadata: { userId: user.id },
    });
    customerId = customer.id;
    await prisma.user.update({ where: { id: user.id }, data: { stripeCustomerId: customerId } });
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
    if (subscription.status === "active" || subscription.status === "trialing") {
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

  await stripe.subscriptions.cancel(user.stripeSubscriptionId);
  await prisma.user.update({ where: { id: user.id }, data: { subscriptionStatus: "CANCELED" } });

  res.json({ status: "CANCELED" });
});

export default router;
