import { Response, Router } from "express";
import { AuthedRequest, requireRole } from "../middleware/auth";
import { prisma } from "../lib/prisma";
import { isEliteNow } from "../lib/elite";
import { ELITE_BASE_MXN, ELITE_IVA_RATE } from "../lib/elitePrice";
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
  hasEliteStripePrice,
  stripePeriodEnd,
  stripeUnavailableBody,
  toLocalSubscriptionStatus,
} from "../lib/stripe";
import { currentSubscription, listCustomerSubscriptions, retireBillableSubscription, syncCheckoutSubscription } from "../lib/eliteBilling";
import { updateStripeUser } from "../lib/subscriptions";
import { startEliteCheckout } from "../lib/eliteCheckout";
import { eliteCheckoutRateLimit, eliteManageRateLimit } from "../lib/authRateLimit";
import { memberBilling, requireMemberBilling } from "../lib/memberBilling";
import { CHECKOUT_URL_INVALID_BODY, isAllowedCheckoutUrl } from "../lib/checkoutUrl";

const router = Router();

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
    priceBaseMxn: ELITE_BASE_MXN,
    ivaRate: ELITE_IVA_RATE,
    configured: memberBilling.open && isStripeConfigured(),
  });
});

// Legacy Stripe-only checkout path; it goes through the same open-subscription claim.
router.post("/checkout", requireMemberBilling, eliteCheckoutRateLimit, async (req: AuthedRequest, res) => {
  const result = await startEliteCheckout(req.userId as string, "STRIPE");
  if (result.status === 200 && !isAllowedCheckoutUrl(result.body.url)) return res.status(502).json(CHECKOUT_URL_INVALID_BODY);
  res.status(result.status).json(result.body);
});

// Fallback confirmation for local dev without the Stripe CLI / webhook forwarding:
// verifies the session directly with Stripe right after the success redirect.
export async function stripeConfirm(req: AuthedRequest, res: Response) {
  const stripe = getStripe();
  const sessionId = typeof req.query.session_id === "string" ? req.query.session_id : undefined;
  if (!stripe || !sessionId) {
    return res.status(400).json({ error: "Falta el identificador de la sesión de pago." });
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
}
router.get("/confirm", eliteManageRateLimit, stripeConfirm);

// Canceling keeps Elite until the end of the period the member already paid for: Stripe
// stops renewing (cancel_at_period_end) and customer.subscription.deleted ends Elite.
export async function stripeCancel(req: AuthedRequest, res: Response) {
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
    await updateStripeUser({
      where: { id: user.id },
      data: { subscriptionStatus: "CANCELED", subscriptionCancelAtPeriodEnd: false },
    }, user.stripeSubscriptionId);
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
  await updateStripeUser({
    where: { id: user.id },
    data: {
      subscriptionStatus: "ACTIVE",
      subscriptionCancelAtPeriodEnd: true,
      ...(activeUntil ? { subscriptionRenewsAt: activeUntil } : {}),
    },
  }, user.stripeSubscriptionId);
  res.json({ status: "ACTIVE", cancelAtPeriodEnd: true, activeUntil });
}
router.post("/cancel", eliteManageRateLimit, stripeCancel);

// Undoes a pending cancellation before the paid period ends; Elite then renews as usual.
export async function stripeResume(req: AuthedRequest, res: Response) {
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
    await updateStripeUser({
      where: { id: user.id },
      data: { subscriptionStatus: toLocalSubscriptionStatus(current?.status ?? "canceled"), subscriptionCancelAtPeriodEnd: false },
    }, user.stripeSubscriptionId);
    return res.status(409).json({ error: "Tu suscripción ya terminó. Suscríbete de nuevo para recuperar Elite." });
  }
  if (!hasEliteStripePrice(current)) {
    // A subscription at another amount (an old price) is never renewed.
    return res.status(409).json({ error: "Esta suscripción tiene un precio anterior y no se puede reanudar. Al terminar tu periodo pagado podrás suscribirte de nuevo.", code: "ELITE_OLD_PRICE" });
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
  await updateStripeUser({
    where: { id: user.id },
    data: { subscriptionStatus: "ACTIVE", subscriptionCancelAtPeriodEnd: false, ...(renewsAt ? { subscriptionRenewsAt: renewsAt } : {}) },
  }, user.stripeSubscriptionId);
  res.json({ status: "ACTIVE", cancelAtPeriodEnd: false, renewsAt });
}
router.post("/resume", requireMemberBilling, eliteManageRateLimit, stripeResume);

export default router;
