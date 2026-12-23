import { Subscription } from "@prisma/client";
import { prisma } from "./prisma";
import { isEliteNow } from "./elite";
import { getStripe, isLiveStripeStatus, isStripeResourceMissing, isTerminalStripeStatus, stripeUnavailableBody } from "./stripe";
import { currentSubscription, listCustomerSubscriptions, retireBillableSubscription, syncCheckoutSubscription } from "./eliteBilling";
import {
  cancelPreapproval,
  createElitePreapproval,
  isMercadoPagoConfigured,
  mercadoPagoUnavailableBody,
} from "./mercadopago";
import { CHECKOUT_URL_INVALID_BODY, isAllowedCheckoutUrl, safeCheckoutUrl } from "./checkoutUrl";
import {
  closeMercadoPagoPending,
  expireLapsed,
  isUniqueViolation,
  openSubscription,
  PENDING_CHECKOUT_TTL_MS,
  Provider,
  syncMercadoPagoSubscription,
  updateStripeUser,
} from "./subscriptions";
import { ALREADY_ELITE, CheckoutResult, PAYMENT_SETTLING, runStripeCheckout } from "./stripeCheckout";

const STRIPE_NOT_CONFIGURED = "Stripe no está configurado. Agrega STRIPE_SECRET_KEY en server/.env para activar los cobros.";
const MP_NOT_CONFIGURED = "Mercado Pago no está configurado en este entorno.";
const STRIPE_CANCEL_PENDING = "Tu Elite sigue activo hasta el fin del periodo pagado. Usa Reanudar para conservarlo.";
const MP_CANCEL_PENDING = "Tu Elite sigue activo hasta el fin del periodo pagado. Podrás suscribirte de nuevo cuando termine.";
const CHECKOUT_PENDING = "Ya tienes un pago de Loyvanta Elite en proceso. Termínalo o intenta de nuevo en una hora.";

type Outcome = CheckoutResult | null;

const conflict = (body: Record<string, unknown>): CheckoutResult => ({ status: 409, body });

function activeConflict(row: Subscription): CheckoutResult {
  if (row.cancelAtPeriodEnd) {
    return conflict({ error: row.provider === "STRIPE" ? STRIPE_CANCEL_PENDING : MP_CANCEL_PENDING, code: "ELITE_CANCEL_PENDING" });
  }
  return conflict({ error: ALREADY_ELITE, code: "ELITE_ACTIVE" });
}

const pendingConflict = (row: Subscription) =>
  conflict({ error: CHECKOUT_PENDING, code: "ELITE_CHECKOUT_PENDING", provider: row.provider, checkoutUrl: safeCheckoutUrl(row.checkoutUrl) });

// A pending checkout younger than the TTL can still be paid and blocks a new one, unless
// the member explicitly chose another payment ("Elegir otra forma de pago").
export const isFreshPending = (row: Pick<Subscription, "createdAt">, now = Date.now()) =>
  now - row.createdAt.getTime() < PENDING_CHECKOUT_TTL_MS;
const isFresh = (row: Subscription) => isFreshPending(row);

async function closePending(id: string) {
  await prisma.subscription.updateMany({ where: { id, status: "PENDING" }, data: { status: "CANCELED" } });
}

// An unpaid Mercado Pago checkout: it is re-read first (it may have just been paid). A
// fresh one blocks a new checkout; an old one, or one the member chose to replace, is
// canceled in Mercado Pago and closed.
async function releaseMercadoPagoPending(open: Subscription, replace: boolean): Promise<Outcome> {
  try {
    if (!replace && isFresh(open)) {
      const row = open.providerSubscriptionId ? (await syncMercadoPagoSubscription(open.id)).row : open;
      if (row.status === "ACTIVE") return activeConflict(row);
      return row.status === "PENDING" ? pendingConflict(row) : null;
    }
    const { result, row } = await closeMercadoPagoPending(open.id);
    return result === "active" ? activeConflict(row) : null;
  } catch {
    return { status: 503, body: mercadoPagoUnavailableBody() };
  }
}

// An unpaid Stripe checkout: a fresh one blocks (unless the member chose to replace it);
// otherwise its Checkout session is expired in Stripe first, so it can no longer be paid.
async function releaseStripePending(open: Subscription, replace: boolean): Promise<Outcome> {
  if (!replace && isFresh(open)) return pendingConflict(open);
  if (open.providerCheckoutId) {
    const stripe = getStripe();
    if (!stripe) return pendingConflict(open);
    try {
      const session = await stripe.checkout.sessions.retrieve(open.providerCheckoutId);
      if (session.status === "complete") return conflict({ error: PAYMENT_SETTLING, code: "ELITE_PAYMENT_SETTLING" });
      if (session.status === "open") await stripe.checkout.sessions.expire(open.providerCheckoutId);
    } catch (err) {
      if (!isStripeResourceMissing(err)) return { status: 503, body: stripeUnavailableBody() };
    }
  }
  await prisma.subscription.updateMany({
    where: { id: open.id, status: "PENDING", providerSubscriptionId: null },
    data: { status: "CANCELED" },
  });
  return null;
}

// Before a Mercado Pago checkout, Stripe (not the local rows) decides whether the member
// still has a Stripe subscription: a live one is synced and refused, a past_due/unpaid one
// is canceled so it stops charging, and then the Stripe subscription is detached.
async function releaseStripeForMercadoPago(userId: string): Promise<Outcome> {
  const user = await prisma.user.findUniqueOrThrow({ where: { id: userId } });
  const stripeRows = await prisma.subscription.count({ where: { userId, provider: "STRIPE", status: "ACTIVE" } });
  if (!user.stripeSubscriptionId && !user.stripeCustomerId && !stripeRows) return null;

  const stripe = getStripe();
  if (!stripe) {
    // Cannot be verified: keep refusing rather than risk two subscriptions billing.
    if (stripeRows || (user.stripeSubscriptionId && isEliteNow(user))) return conflict({ error: ALREADY_ELITE, code: "ELITE_ACTIVE" });
  } else {
    const refuseLive = async (subscriptionId: string) => {
      await syncCheckoutSubscription(stripe, userId, subscriptionId);
      const open = await openSubscription(userId);
      return open ? activeConflict(open) : conflict({ error: ALREADY_ELITE, code: "ELITE_ACTIVE" });
    };
    const retire = async (subscriptionId: string): Promise<Outcome> => {
      const result = await retireBillableSubscription(stripe, subscriptionId);
      if (result === "live") return refuseLive(subscriptionId);
      if (result === "payment_settling") return conflict({ error: PAYMENT_SETTLING, code: "ELITE_PAYMENT_SETTLING" });
      return null;
    };
    try {
      if (user.stripeSubscriptionId) {
        const sub = await currentSubscription(stripe, user.stripeSubscriptionId);
        if (sub && isLiveStripeStatus(sub.status)) return await refuseLive(sub.id);
        if (sub && !isTerminalStripeStatus(sub.status)) {
          const outcome = await retire(sub.id);
          if (outcome) return outcome;
        }
      }
      if (user.stripeCustomerId) {
        let subs: Awaited<ReturnType<typeof listCustomerSubscriptions>>["data"] = [];
        try {
          subs = (await listCustomerSubscriptions(stripe, user.stripeCustomerId)).data;
        } catch (err) {
          if (!isStripeResourceMissing(err)) throw err;
        }
        const live = subs.find((s) => isLiveStripeStatus(s.status));
        if (live) return await refuseLive(live.id);
        for (const billable of subs.filter((s) => !isTerminalStripeStatus(s.status))) {
          const outcome = await retire(billable.id);
          if (outcome) return outcome;
        }
        // An unpaid Checkout session of the customer could still be paid after the switch
        // and open a Stripe subscription next to the Mercado Pago one: expire them all.
        let sessions: Awaited<ReturnType<typeof stripe.checkout.sessions.list>>["data"] = [];
        try {
          sessions = (await stripe.checkout.sessions.list({ customer: user.stripeCustomerId, status: "open", limit: 100 })).data;
        } catch (err) {
          if (!isStripeResourceMissing(err)) throw err;
        }
        for (const session of sessions) {
          try {
            await stripe.checkout.sessions.expire(session.id);
          } catch (err) {
            // Completed or expired meanwhile: a completed one is handled by its webhook.
            if (!isStripeResourceMissing(err) && (err as { code?: string } | null)?.code !== "checkout_session_not_open") throw err;
          }
        }
      }
    } catch {
      return { status: 503, body: stripeUnavailableBody() };
    }
  }

  // Nothing bills in Stripe any more.
  if (user.stripeSubscriptionId) {
    await updateStripeUser({ where: { id: userId }, data: { subscriptionStatus: "CANCELED", subscriptionCancelAtPeriodEnd: false } }, user.stripeSubscriptionId);
    // Late Stripe events for the old subscription must not touch the member's new one.
    await updateStripeUser({ where: { id: userId }, data: { stripeSubscriptionId: null } }, user.stripeSubscriptionId);
  }
  await prisma.subscription.updateMany({
    where: { userId, provider: "STRIPE", status: "ACTIVE" },
    data: { status: "CANCELED", cancelAtPeriodEnd: false },
  });
  return null;
}

// Lapsed Mercado Pago subscriptions (payments failing) are canceled before a new checkout,
// so Mercado Pago stops retrying them; one that was paid meanwhile is refused instead.
async function releaseMercadoPagoPastDue(userId: string): Promise<Outcome> {
  const rows = await prisma.subscription.findMany({ where: { userId, provider: "MERCADOPAGO", status: "PAST_DUE" } });
  for (const row of rows) {
    try {
      const { row: synced } = await syncMercadoPagoSubscription(row.id);
      if (synced.status === "ACTIVE") return activeConflict(synced);
      if (synced.status === "PAST_DUE" && synced.providerSubscriptionId) await cancelPreapproval(synced.providerSubscriptionId);
    } catch {
      return { status: 503, body: mercadoPagoUnavailableBody() };
    }
    await prisma.subscription.updateMany({ where: { id: row.id, status: "PAST_DUE" }, data: { status: "CANCELED" } });
  }
  return null;
}

async function stripeCheckout(userId: string): Promise<CheckoutResult> {
  // A Stripe subscription already open is checked against Stripe by the Stripe flow
  // (which keeps the Subscription rows in sync); otherwise the slot is claimed first.
  let claimedId: string | null = null;
  const open = await openSubscription(userId);
  // The member's open Stripe row identifies this checkout attempt (see runStripeCheckout).
  let attemptId = open?.id;
  // Another provider claimed the slot since the checks in startEliteCheckout.
  if (open && open.provider !== "STRIPE") return open.status === "ACTIVE" ? activeConflict(open) : pendingConflict(open);
  if (!open) {
    try {
      claimedId = (await prisma.subscription.create({ data: { userId, provider: "STRIPE", status: "PENDING" } })).id;
    } catch (err) {
      if (!isUniqueViolation(err)) throw err;
      const winner = await openSubscription(userId);
      if (winner && winner.provider !== "STRIPE") return winner.status === "ACTIVE" ? activeConflict(winner) : pendingConflict(winner);
      attemptId = winner?.id;
    }
  }

  const result = await runStripeCheckout(userId, claimedId ?? attemptId);
  if (result.status === 200 && !isAllowedCheckoutUrl(result.body.url)) {
    // Never hand out a payment link outside the allowed hosts: the session is expired and
    // the slot freed.
    if (result.sessionId) await getStripe()?.checkout.sessions.expire(result.sessionId).catch(() => undefined);
    await prisma.subscription.updateMany({
      where: { userId, provider: "STRIPE", status: "PENDING", providerSubscriptionId: null },
      data: { status: "CANCELED" },
    });
    console.error("[elite] Stripe devolvió un enlace de pago fuera de los dominios permitidos", { user: userId });
    return { status: 502, body: CHECKOUT_URL_INVALID_BODY };
  }
  if (result.status === 200) {
    const data = { checkoutUrl: result.body.url as string, providerCheckoutId: result.sessionId ?? null };
    const pending = await prisma.subscription.findFirst({ where: { userId, provider: "STRIPE", status: "PENDING", providerSubscriptionId: null } });
    if (pending) {
      await prisma.subscription.update({ where: { id: pending.id }, data });
      return result;
    }
    // The previous Stripe subscription turned out to be over: this checkout holds the slot now.
    try {
      if (!(await openSubscription(userId))) {
        await prisma.subscription.create({ data: { userId, provider: "STRIPE", status: "PENDING", ...data } });
        return result;
      }
    } catch (err) {
      if (!isUniqueViolation(err)) throw err;
    }
    const winner = await openSubscription(userId);
    if (winner && winner.provider !== "STRIPE") {
      // Another provider took the slot meanwhile: this Stripe session must not be paid.
      if (result.sessionId) await getStripe()?.checkout.sessions.expire(result.sessionId).catch(() => undefined);
      return winner.status === "ACTIVE" ? activeConflict(winner) : pendingConflict(winner);
    }
  } else if (claimedId) {
    // Closed, not deleted: the runtime role has no DELETE on Subscription.
    await prisma.subscription.updateMany({ where: { id: claimedId, status: "PENDING", providerSubscriptionId: null }, data: { status: "CANCELED" } });
  }
  return result;
}

async function mercadoPagoCheckout(userId: string): Promise<CheckoutResult> {
  let row: Subscription;
  try {
    row = await prisma.subscription.create({ data: { userId, provider: "MERCADOPAGO", status: "PENDING" } });
  } catch (err) {
    if (!isUniqueViolation(err)) throw err;
    const winner = await openSubscription(userId);
    if (!winner) return conflict({ error: CHECKOUT_PENDING, code: "ELITE_CHECKOUT_PENDING" });
    return winner.status === "ACTIVE" ? activeConflict(winner) : pendingConflict(winner);
  }

  const user = await prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { email: true } });
  const clientUrl = process.env.CLIENT_URL || "http://localhost:3000";
  try {
    const created = await createElitePreapproval({
      externalReference: row.id,
      payerEmail: user.email,
      backUrl: `${clientUrl}/miembro/dashboard/elite?provider=mercadopago`,
    });
    if (!isAllowedCheckoutUrl(created.init_point)) {
      await cancelPreapproval(created.id).catch(() => undefined);
      await closePending(row.id);
      console.error("[elite] Mercado Pago devolvió un enlace de pago fuera de los dominios permitidos", { subscription: row.id });
      return { status: 502, body: CHECKOUT_URL_INVALID_BODY };
    }
    await prisma.subscription.update({
      where: { id: row.id },
      data: { providerSubscriptionId: created.id, checkoutUrl: created.init_point },
    });
    return { status: 200, body: { url: created.init_point } };
  } catch {
    // Frees the slot; the idempotency key makes a lost-response preapproval harmless.
    await closePending(row.id);
    return { status: 503, body: mercadoPagoUnavailableBody() };
  }
}

// Starts an Elite checkout with the given provider, enforcing one open subscription per
// member across providers (also in the database, through the partial unique index).
// replacePending: the member chose «Elegir otra forma de pago» while a checkout was still
// pending: that checkout is closed with its provider first, even if it is recent.
export async function startEliteCheckout(
  userId: string,
  provider: Provider,
  opts: { replacePending?: boolean } = {}
): Promise<CheckoutResult> {
  const replace = Boolean(opts.replacePending);
  if (provider === "MERCADOPAGO" && !isMercadoPagoConfigured()) {
    return { status: 503, body: { error: MP_NOT_CONFIGURED, code: "PROVIDER_NOT_CONFIGURED" } };
  }
  if (provider === "STRIPE" && !getStripe()) {
    return { status: 503, body: { error: STRIPE_NOT_CONFIGURED } };
  }

  await expireLapsed(userId);
  const open = await openSubscription(userId);
  if (open?.provider === "MERCADOPAGO") {
    if (open.status === "ACTIVE") return activeConflict(open);
    const outcome = await releaseMercadoPagoPending(open, replace);
    if (outcome) return outcome;
  } else if (open?.provider === "STRIPE" && open.status === "PENDING" && (provider === "MERCADOPAGO" || replace || !isFresh(open))) {
    // A recent Stripe checkout with Stripe asked again is reused (same open session).
    const outcome = await releaseStripePending(open, replace);
    if (outcome) return outcome;
  }

  const pastDue = await releaseMercadoPagoPastDue(userId);
  if (pastDue) return pastDue;

  if (provider === "STRIPE") return stripeCheckout(userId);

  const stripeOutcome = await releaseStripeForMercadoPago(userId);
  if (stripeOutcome) return stripeOutcome;
  return mercadoPagoCheckout(userId);
}

