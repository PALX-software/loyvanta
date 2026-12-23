import { Request, Response } from "express";
import { prisma } from "../lib/prisma";
import { getStripe } from "../lib/stripe";
import { currentSubscription, enforceEliteStripePrice, stripeUserState, syncCheckoutSubscription } from "../lib/eliteBilling";
import { updateStripeUser } from "../lib/subscriptions";
import Stripe from "stripe";

export async function handleStripeWebhook(req: Request, res: Response) {
  const stripe = getStripe();
  const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET;
  if (!stripe || !webhookSecret) {
    return res.status(503).send("Webhook de Stripe no configurado");
  }

  const signature = req.headers["stripe-signature"];
  let event: Stripe.Event;
  try {
    event = stripe.webhooks.constructEvent(req.body, signature as string, webhookSecret);
  } catch (err) {
    const message = err instanceof Error ? err.message : "Firma no válida";
    return res.status(400).send(`Error del webhook: ${message}`);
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
      let current = await currentSubscription(stripe, id);
      for (const { id: userId } of tracked) {
        // Another amount never grants Elite: it is canceled, or stops renewing (see eliteBilling).
        current = await enforceEliteStripePrice(stripe, userId, current);
        await updateStripeUser({ where: { id: userId }, data: stripeUserState(current) }, id);
      }
      break;
    }
  }

  res.json({ received: true });
}
