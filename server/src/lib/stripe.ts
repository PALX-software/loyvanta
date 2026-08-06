import Stripe from "stripe";

export const ELITE_PRICE_MXN_CENTS = 19900; // $199.00 MXN/mes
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
