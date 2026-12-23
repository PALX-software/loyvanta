import Stripe from "stripe";
import { ELITE_TOTAL_CENTS } from "./elitePrice";

// $230.84 MXN al mes: $199 + 16 % de IVA (ver lib/elitePrice.ts).
export const ELITE_PRICE_MXN_CENTS = ELITE_TOTAL_CENTS;
export const ELITE_CURRENCY = "mxn";

let client: Stripe | null = null;
let attempted = false;

export function getStripe(): Stripe | null {
  if (attempted) return client;
  attempted = true;
  const key = process.env.STRIPE_SECRET_KEY;
  if (!key) return null;
  client = new Stripe(key);
  return client;
}

export function isStripeConfigured() {
  return Boolean(process.env.STRIPE_SECRET_KEY);
}

export type LocalSubscriptionStatus = "ACTIVE" | "PAST_DUE" | "CANCELED";

// One mapping for the webhook, /confirm and /checkout: a trial grants Elite like a
// paid period; anything that is not active, trialing or past_due no longer does.
export function toLocalSubscriptionStatus(status: string): LocalSubscriptionStatus {
  if (status === "active" || status === "trialing") return "ACTIVE";
  if (status === "past_due") return "PAST_DUE";
  return "CANCELED";
}

// Stripe statuses after which the subscription can never bill or activate again.
export function isTerminalStripeStatus(status: string) {
  return status === "canceled" || status === "incomplete_expired";
}

export function isStripeResourceMissing(err: unknown) {
  return (err as { code?: unknown } | null)?.code === "resource_missing";
}

// Cancels a subscription, treating "already canceled / no longer exists" as success.
// Any other failure is rethrown, so callers never assume a cancellation that did not happen.
export async function cancelStripeSubscription(stripe: Stripe, subscriptionId: string) {
  try {
    await stripe.subscriptions.cancel(subscriptionId);
  } catch (err) {
    if (isStripeResourceMissing(err)) return;
    if ((err as { type?: unknown } | null)?.type !== "StripeInvalidRequestError") throw err;
    // Stripe refuses to cancel a subscription that is already canceled; confirm that is the case.
    let current: Stripe.Subscription;
    try {
      current = await stripe.subscriptions.retrieve(subscriptionId);
    } catch (retrieveErr) {
      if (isStripeResourceMissing(retrieveErr)) return;
      throw err;
    }
    if (!isTerminalStripeStatus(current.status)) throw err;
  }
}

// Statuses that grant Elite and are being billed normally.
export function isLiveStripeStatus(status: string) {
  return status === "active" || status === "trialing";
}

export const STRIPE_UNAVAILABLE_CODE = "STRIPE_UNAVAILABLE";
export const STRIPE_UNAVAILABLE_MESSAGE =
  "No pudimos comunicarnos con Stripe para procesar tu suscripción. Intenta de nuevo en unos minutos.";

export function stripeUnavailableBody(message = STRIPE_UNAVAILABLE_MESSAGE) {
  return { error: message, code: STRIPE_UNAVAILABLE_CODE };
}

// Whether a Stripe subscription bills exactly Elite: a single item, quantity 1, at
// ELITE_TOTAL_CENTS in MXN, monthly. Any other amount (e.g. an old $199 price) never
// grants Elite (docs/adr-suscripciones-elite.md).
export function hasEliteStripePrice(sub: Pick<Stripe.Subscription, "items"> | null | undefined) {
  const items = sub?.items?.data ?? [];
  if (items.length !== 1) return false;
  const [item] = items;
  const price = item.price;
  return Boolean(
    price
      && (item.quantity ?? 1) === 1
      && price.unit_amount === ELITE_TOTAL_CENTS
      && price.currency === ELITE_CURRENCY
      && price.recurring?.interval === "month"
      && (price.recurring?.interval_count ?? 1) === 1
  );
}

// Whether a Checkout session charges exactly Elite (its line_items must be expanded).
export function hasEliteCheckoutAmount(session: Pick<Stripe.Checkout.Session, "line_items">) {
  const items = session.line_items?.data ?? [];
  if (items.length !== 1) return false;
  const [item] = items;
  return Boolean(
    item.price
      && (item.quantity ?? 1) === 1
      && item.price.unit_amount === ELITE_TOTAL_CENTS
      && item.price.currency === ELITE_CURRENCY
      && item.price.recurring?.interval === "month"
      && (item.price.recurring?.interval_count ?? 1) === 1
  );
}

// End of the period the member already paid for, from the subscription's first item.
export function stripePeriodEnd(sub: Pick<Stripe.Subscription, "items"> | null | undefined) {
  const end = sub?.items?.data?.[0]?.current_period_end;
  return end ? new Date(end * 1000) : undefined;
}
