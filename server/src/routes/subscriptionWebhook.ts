import { Request, Response } from "express";
import { prisma } from "../lib/prisma";
import { getStripe, toLocalSubscriptionStatus } from "../lib/stripe";
import { currentSubscription, syncCheckoutSubscription } from "../lib/eliteBilling";
import { updateStripeUser } from "../lib/subscriptions";
import Stripe from "stripe";

export async function handleStripeWebhook(req: Request, res: Response) {
  const stripe = getStripe();
  const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET;
  if (!stripe || !webhookSecret) {
    return res.status(503).send("Stripe webhook not configured");
  }

  const signature = req.headers["stripe-signature"];
  let event: Stripe.Event;
  try {
    event = stripe.webhooks.constructEvent(req.body, signature as string, webhookSecret);
  } catch (err) {
    const message = err instanceof Error ? err.message : "Invalid signature";
    return res.status(400).send(`Webhook Error: ${message}`);
  }

  // Events can arrive late, twice or out of order, so their payload is only a hint: each
  // handler reads the subscription's current status from Stripe before changing Elite.
  // A Stripe error answers 500 and Stripe redelivers the event later.
  switch (event.type) {
    case "checkout.session.completed": {
      const session = event.data.object as Stripe.Checkout.Session;
      const userId = session.metadata?.userId;
      const subscriptionId = typeof session.subscription === "string" ? session.subscription : session.subscription?.id;
      if (userId && subscriptionId) {
        await syncCheckoutSubscription(stripe, userId, subscriptionId);
      }
      break;
    }
    case "customer.subscription.updated":
    case "customer.subscription.deleted": {
      const { id } = event.data.object as Stripe.Subscription;
      const tracked = await prisma.user.findMany({ where: { stripeSubscriptionId: id }, select: { id: true } });
      if (!tracked.length) break;
      const current = await currentSubscription(stripe, id);
      const status = toLocalSubscriptionStatus(current?.status ?? "canceled");
      const periodEnd = current?.items?.data?.[0]?.current_period_end;
      for (const { id: userId } of tracked) {
        await updateStripeUser({
          where: { id: userId },
          data: {
            subscriptionStatus: status,
            // Pending cancellation is only meaningful while Stripe still bills the period.
            subscriptionCancelAtPeriodEnd: status === "ACTIVE" && Boolean(current?.cancel_at_period_end),
            ...(periodEnd ? { subscriptionRenewsAt: new Date(periodEnd * 1000) } : {}),
          },
        }, id);
      }
      break;
    }
  }

  res.json({ received: true });
}
