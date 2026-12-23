import Stripe from "stripe";
import { prisma } from "./prisma";
import { closeMercadoPagoPending, OPEN_STATUSES, updateStripeUser } from "./subscriptions";
import {
  cancelStripeSubscription,
  hasEliteStripePrice,
  isLiveStripeStatus,
  isStripeResourceMissing,
  isTerminalStripeStatus,
  LocalSubscriptionStatus,
  stripePeriodEnd,
  toLocalSubscriptionStatus,
} from "./stripe";

// How many of a customer's subscriptions we inspect. One member has one Stripe customer,
// and each subscription there was opened by an Elite Checkout of that member.
const CUSTOMER_SUBSCRIPTIONS_LIMIT = 10;

const idOf = (value: string | { id: string } | null | undefined) =>
  typeof value === "string" ? value : value?.id ?? null;

const invoiceOf = (sub: Stripe.Subscription) =>
  sub.latest_invoice && typeof sub.latest_invoice === "object" ? sub.latest_invoice : null;

const periodEndOf = (sub: Stripe.Subscription) => stripePeriodEnd(sub);

// Earliest first; the id breaks ties so concurrent callers pick the same subscription.
const byCreation = (a: Stripe.Subscription, b: Stripe.Subscription) =>
  a.created - b.created || a.id.localeCompare(b.id);

export function listCustomerSubscriptions(stripe: Stripe, customerId: string) {
  return stripe.subscriptions.list({ customer: customerId, status: "all", limit: CUSTOMER_SUBSCRIPTIONS_LIMIT });
}

// Current status in Stripe; a subscription Stripe no longer knows counts as canceled.
export async function currentSubscription(stripe: Stripe, subscriptionId: string): Promise<Stripe.Subscription | null> {
  try {
    return await stripe.subscriptions.retrieve(subscriptionId);
  } catch (err) {
    if (isStripeResourceMissing(err)) return null;
    throw err;
  }
}

// The member's Elite columns as Stripe reports the subscription now (null: Stripe no longer
// knows it, so it counts as canceled). Shared by the customer.subscription.* webhooks and
// GET /member/elite.
export function stripeUserState(current: Stripe.Subscription | null) {
  const status = toLocalSubscriptionStatus(current?.status ?? "canceled");
  const periodEnd = stripePeriodEnd(current);
  return {
    subscriptionStatus: status,
    // Pending cancellation is only meaningful while Stripe still bills the period.
    subscriptionCancelAtPeriodEnd: status === "ACTIVE" && Boolean(current?.cancel_at_period_end),
    ...(periodEnd ? { subscriptionRenewsAt: periodEnd } : {}),
  };
}

// Re-reads one Stripe subscription and applies it to the member through updateStripeUser
// (only if it is still the member's current subscription). Stripe errors are thrown.
export async function syncStripeUser(stripe: Stripe, userId: string, subscriptionId: string) {
  const current = await enforceEliteStripePrice(stripe, userId, await currentSubscription(stripe, subscriptionId));
  return updateStripeUser({ where: { id: userId }, data: stripeUserState(current) }, subscriptionId);
}

async function voidOpenInvoice(stripe: Stripe, invoice: Stripe.Invoice | null, subscriptionId: string) {
  if (!invoice || invoice.status !== "open") return;
  // Stripe stops collecting open invoices of a canceled subscription; voiding is cleanup,
  // so a failure here is logged instead of blocking the member.
  try {
    await stripe.invoices.voidInvoice(invoice.id as string);
  } catch (err) {
    console.warn("[elite] No se pudo anular la factura abierta de una suscripción cancelada", {
      subscription: subscriptionId,
      invoice: invoice.id,
      error: (err as { code?: string } | null)?.code ?? "unknown",
    });
  }
}

export type RetireResult = "canceled" | "live" | "payment_settling";

// Stops a past_due / unpaid / incomplete / paused subscription before a new Checkout.
// Re-reads it first: if it became live, or its latest invoice was just paid (the status
// update is still on its way), it is left alone so the member is not left unprotected.
export async function retireBillableSubscription(stripe: Stripe, subscriptionId: string): Promise<RetireResult> {
  let sub: Stripe.Subscription;
  try {
    sub = await stripe.subscriptions.retrieve(subscriptionId, { expand: ["latest_invoice"] });
  } catch (err) {
    if (isStripeResourceMissing(err)) return "canceled";
    throw err;
  }
  if (isTerminalStripeStatus(sub.status)) return "canceled";
  if (isLiveStripeStatus(sub.status)) return "live";
  const invoice = invoiceOf(sub);
  if (invoice?.status === "paid") return "payment_settling";

  await cancelStripeSubscription(stripe, subscriptionId);
  await voidOpenInvoice(stripe, invoice, subscriptionId);
  return "canceled";
}

function paidPaymentOf(invoice: Stripe.Invoice | null) {
  if (!invoice || invoice.status !== "paid") return null;
  const payment = invoice.payments?.data?.find((p) => p.status === "paid")?.payment;
  const paymentIntent = idOf(payment?.payment_intent as string | { id: string } | undefined);
  if (paymentIntent) return { payment_intent: paymentIntent };
  const charge = idOf(payment?.charge as string | { id: string } | undefined);
  return charge ? { charge } : null;
}

const isAlreadyRefunded = (err: unknown) =>
  (err as { code?: unknown } | null)?.code === "charge_already_refunded";

// Cancels a duplicate subscription of the member. When it was billing normally its latest
// paid invoice is refunded first, so a retry after a failed cancel refunds nothing twice
// (same idempotency key, and an already refunded charge counts as done).
async function retireDuplicate(stripe: Stripe, duplicateId: string, keptId: string) {
  const dup = await stripe.subscriptions.retrieve(duplicateId, { expand: ["latest_invoice.payments"] });
  if (isTerminalStripeStatus(dup.status)) return;
  const invoice = invoiceOf(dup);
  let refunded = false;
  if (isLiveStripeStatus(dup.status)) {
    const payment = paidPaymentOf(invoice);
    if (payment) {
      try {
        await stripe.refunds.create(
          { ...payment, reason: "duplicate", metadata: { duplicateSubscription: dup.id, keptSubscription: keptId } },
          { idempotencyKey: `elite-duplicate-refund:${invoice?.id}` }
        );
      } catch (err) {
        if (!isAlreadyRefunded(err)) throw err;
      }
      refunded = true;
    }
  }
  await cancelStripeSubscription(stripe, dup.id);
  await voidOpenInvoice(stripe, invoice, dup.id);
  // Ids only: no names, emails or card data in the logs.
  console.warn("[elite] Suscripción duplicada cancelada", {
    duplicate: dup.id,
    kept: keptId,
    status: dup.status,
    refundedInvoice: refunded ? invoice?.id : null,
  });
}

// Cancels now a subscription at another amount that never granted Elite: its latest paid
// invoice is refunded first (same idempotency key on retries; an already refunded charge
// counts as done), then it is canceled and its open invoice voided. Ids only in the logs.
async function retireWrongPrice(stripe: Stripe, subscriptionId: string) {
  const sub = await stripe.subscriptions.retrieve(subscriptionId, { expand: ["latest_invoice.payments"] });
  if (isTerminalStripeStatus(sub.status)) return;
  const invoice = invoiceOf(sub);
  const payment = paidPaymentOf(invoice);
  if (payment) {
    try {
      await stripe.refunds.create(
        { ...payment, reason: "requested_by_customer", metadata: { wrongPriceSubscription: sub.id } },
        { idempotencyKey: `elite-price-refund:${invoice?.id}` }
      );
    } catch (err) {
      if (!isAlreadyRefunded(err)) throw err;
    }
  }
  await cancelStripeSubscription(stripe, sub.id);
  await voidOpenInvoice(stripe, invoice, sub.id);
  console.warn("[elite] Suscripción de Stripe con otro monto cancelada y reembolsada", {
    subscription: sub.id,
    status: sub.status,
    refundedInvoice: payment ? invoice?.id ?? null : null,
  });
}

// A Stripe subscription that does not bill exactly Elite (hasEliteStripePrice) never grants
// Elite and must not keep billing, as with Mercado Pago (docs/adr-suscripciones-elite.md):
// - if it is the member's current subscription and already granted Elite (an old price),
//   it stops renewing (cancel_at_period_end) and the paid period is kept, never refunded;
// - otherwise it is canceled now and its paid invoice refunded.
// Returns the subscription as Stripe reports it afterwards. Stripe errors are thrown.
export async function enforceEliteStripePrice(
  stripe: Stripe,
  userId: string,
  sub: Stripe.Subscription | null
): Promise<Stripe.Subscription | null> {
  if (!sub || isTerminalStripeStatus(sub.status) || hasEliteStripePrice(sub)) return sub;
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { stripeSubscriptionId: true, subscriptionStatus: true } });
  const granted = user?.stripeSubscriptionId === sub.id && user.subscriptionStatus === "ACTIVE" && isLiveStripeStatus(sub.status);
  if (granted) {
    if (sub.cancel_at_period_end) return sub;
    console.warn("[elite] Suscripción de Stripe con otro monto; deja de renovarse al terminar el periodo pagado", { subscription: sub.id });
    return stripe.subscriptions.update(sub.id, { cancel_at_period_end: true });
  }
  await retireWrongPrice(stripe, sub.id);
  return currentSubscription(stripe, sub.id);
}

// Saves the subscription of a completed Checkout for the member without ever leaving two
// subscriptions billing: Stripe's current status decides Elite, and if the member already
// has another live subscription the earliest one is kept and the others are canceled
// (the duplicate's paid invoice refunded). Errors from Stripe are rethrown.
export async function syncCheckoutSubscription(
  stripe: Stripe,
  userId: string,
  subscriptionId: string
): Promise<LocalSubscriptionStatus | null> {
  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user) return null;

  // A subscription at another amount is canceled (and refunded) instead of granting Elite.
  const sub = await enforceEliteStripePrice(stripe, userId, await currentSubscription(stripe, subscriptionId));
  const local = toLocalSubscriptionStatus(sub?.status ?? "canceled");

  if (!sub || local !== "ACTIVE") {
    // A late event for an old subscription must not replace the member's current one;
    // updateStripeUser also refuses it while another provider's subscription is open, or
    // when no Stripe subscription is stored (the member switched to Mercado Pago).
    if (user.stripeSubscriptionId && user.stripeSubscriptionId !== subscriptionId) return null;
    const applied = await updateStripeUser({
      where: { id: userId },
      data: { subscriptionStatus: local, stripeSubscriptionId: subscriptionId, subscriptionCancelAtPeriodEnd: false },
    }, subscriptionId);
    return applied ? local : null;
  }

  // The member has a Mercado Pago subscription open. If it is only a pending checkout,
  // the Stripe payment wins: the pending one is canceled in Mercado Pago and closed. If it
  // is active (or was just paid), this Stripe one is a duplicate across providers, so its
  // charge is refunded and it is canceled.
  const otherProvider = await prisma.subscription.findFirst({
    where: { userId, provider: { not: "STRIPE" }, status: { in: OPEN_STATUSES } },
  });
  if (otherProvider) {
    const closed = otherProvider.status === "PENDING" && otherProvider.provider === "MERCADOPAGO"
      ? (await closeMercadoPagoPending(otherProvider.id)).result
      : "active";
    if (closed === "active") {
      await retireDuplicate(stripe, sub.id, `${otherProvider.provider.toLowerCase()}:${otherProvider.id}`);
      return null;
    }
    console.warn("[elite] Pago de Stripe completado con un checkout de Mercado Pago pendiente; se cierra el pendiente", {
      user: userId,
      closed: otherProvider.id,
    });
  }

  const customerId = idOf(sub.customer as string | { id: string });
  const others = customerId ? (await listCustomerSubscriptions(stripe, customerId)).data : [];
  const subs = [sub, ...others.filter((s) => s.id !== sub.id)];
  // Prefer a subscription at the Elite price, then one that keeps renewing over one whose
  // cancellation is pending; among equals, the earliest.
  const kept = subs
    .filter((s) => isLiveStripeStatus(s.status))
    .sort((a, b) =>
      Number(!hasEliteStripePrice(a)) - Number(!hasEliteStripePrice(b))
      || Number(Boolean(a.cancel_at_period_end)) - Number(Boolean(b.cancel_at_period_end))
      || byCreation(a, b))[0];

  for (const other of subs) {
    if (other.id === kept.id || isTerminalStripeStatus(other.status)) continue;
    await retireDuplicate(stripe, other.id, kept.id);
  }

  const renewsAt = periodEndOf(kept);
  const applied = await updateStripeUser({
    where: { id: userId },
    data: {
      subscriptionStatus: "ACTIVE",
      stripeSubscriptionId: kept.id,
      subscriptionCancelAtPeriodEnd: Boolean(kept.cancel_at_period_end),
      ...(customerId && !user.stripeCustomerId ? { stripeCustomerId: customerId } : {}),
      ...(renewsAt ? { subscriptionRenewsAt: renewsAt } : {}),
    },
  }, kept.id);
  return applied ? "ACTIVE" : null;
}
