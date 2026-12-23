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
import {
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
  conflict({ error: CHECKOUT_PENDING, code: "ELITE_CHECKOUT_PENDING", provider: row.provider, checkoutUrl: row.checkoutUrl });

const isFresh = (row: Subscription) => Date.now() - row.createdAt.getTime() < PENDING_CHECKOUT_TTL_MS;

async function closePending(id: string) {
  await prisma.subscription.updateMany({ where: { id, status: "PENDING" }, data: { status: "CANCELED" } });
}

// An unpaid Mercado Pago checkout: re-read it (it may have just been paid); a fresh one
// blocks a new checkout, an old one is canceled in Mercado Pago and closed.
async function releaseMercadoPagoPending(open: Subscription): Promise<Outcome> {
  let row = open;
  try {
    if (open.providerSubscriptionId) row = (await syncMercadoPagoSubscription(open.id)).row;
    if (row.status === "ACTIVE") return activeConflict(row);
    if (row.status !== "PENDING") return null;
    if (isFresh(row)) return pendingConflict(row);
    if (row.providerSubscriptionId) await cancelPreapproval(row.providerSubscriptionId);
  } catch {
    return { status: 503, body: mercadoPagoUnavailableBody() };
  }
  await closePending(row.id);
  return null;
}

// An unpaid Stripe checkout when the member now wants Mercado Pago: a fresh one blocks;
// an old one has its Checkout session expired in Stripe first, so it can no longer be paid.
async function releaseStripePending(open: Subscription): Promise<Outcome> {
  if (isFresh(open)) return pendingConflict(open);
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
      }
    } catch {
      return { status: 503, body: stripeUnavailableBody() };
    }
  }

  // Nothing bills in Stripe any more.
  if (user.stripeSubscriptionId) {
    await updateStripeUser({ where: { id: userId }, data: { subscriptionStatus: "CANCELED", subscriptionCancelAtPeriodEnd: false } });
    // Late Stripe events for the old subscription must not touch the member's new one.
    await prisma.user.update({ where: { id: userId }, data: { stripeSubscriptionId: null } });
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
  // Another provider claimed the slot since the checks in startEliteCheckout.
  if (open && open.provider !== "STRIPE") return open.status === "ACTIVE" ? activeConflict(open) : pendingConflict(open);
  if (!open) {
    try {
      claimedId = (await prisma.subscription.create({ data: { userId, provider: "STRIPE", status: "PENDING" } })).id;
    } catch (err) {
      if (!isUniqueViolation(err)) throw err;
      const winner = await openSubscription(userId);
      if (winner && winner.provider !== "STRIPE") return winner.status === "ACTIVE" ? activeConflict(winner) : pendingConflict(winner);
    }
  }

  const result = await runStripeCheckout(userId);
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
export async function startEliteCheckout(userId: string, provider: Provider): Promise<CheckoutResult> {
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
    const outcome = await releaseMercadoPagoPending(open);
    if (outcome) return outcome;
  } else if (open?.provider === "STRIPE" && provider === "MERCADOPAGO" && open.status === "PENDING") {
    const outcome = await releaseStripePending(open);
    if (outcome) return outcome;
  }

  const pastDue = await releaseMercadoPagoPastDue(userId);
  if (pastDue) return pastDue;

  if (provider === "STRIPE") return stripeCheckout(userId);

  const stripeOutcome = await releaseStripeForMercadoPago(userId);
  if (stripeOutcome) return stripeOutcome;
  return mercadoPagoCheckout(userId);
}

