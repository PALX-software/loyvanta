import { Prisma, Subscription } from "@prisma/client";
import { prisma } from "./prisma";
import {
  cancelPreapproval,
  getPreapproval,
  hasEliteTerms,
  MpPreapproval,
} from "./mercadopago";

// Provider-agnostic Elite subscriptions (docs/adr-suscripciones-elite.md).
// A member has at most one OPEN subscription (PENDING or ACTIVE) across providers; the
// partial unique index "Subscription_one_open_per_user" enforces it in the database.
// User.subscriptionStatus / subscriptionRenewsAt / subscriptionCancelAtPeriodEnd keep the
// member's effective Elite state, written from the member's current subscription.

export type Provider = "STRIPE" | "MERCADOPAGO";
export type SubscriptionStatus = "PENDING" | "ACTIVE" | "PAST_DUE" | "CANCELED";
export const OPEN_STATUSES: SubscriptionStatus[] = ["PENDING", "ACTIVE"];
// A checkout left unpaid this long no longer blocks a new one (the old one is closed first).
export const PENDING_CHECKOUT_TTL_MS = 60 * 60 * 1000;
// Grace after the last approved charge's month, for Mercado Pago's own retry timing.
const PAYMENT_GRACE_MS = 3 * 24 * 60 * 60 * 1000;
// The lock is held while Mercado Pago is asked for the current state.
const SYNC_TX_OPTIONS = { timeout: 25_000, maxWait: 10_000 };

type Tx = Prisma.TransactionClient;

export function isUniqueViolation(err: unknown) {
  return err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002";
}

export function openSubscription(userId: string, db: Tx | typeof prisma = prisma) {
  return db.subscription.findFirst({ where: { userId, status: { in: OPEN_STATUSES } } });
}

async function lockRow(tx: Tx, id: string) {
  await tx.$queryRaw`SELECT id FROM "Subscription" WHERE id = ${id} FOR UPDATE`;
  return tx.subscription.findUniqueOrThrow({ where: { id } });
}

// Writes the member's effective Elite state from one subscription, unless another of the
// member's subscriptions is the open (current) one. A PENDING checkout changes nothing.
async function applyToUser(tx: Tx, row: Subscription) {
  if (row.status === "PENDING") return;
  const other = await tx.subscription.findFirst({
    where: { userId: row.userId, id: { not: row.id }, status: { in: OPEN_STATUSES } },
    select: { id: true },
  });
  if (other) return;
  await tx.user.update({
    where: { id: row.userId },
    data: {
      subscriptionStatus: row.status,
      subscriptionCancelAtPeriodEnd: row.status === "ACTIVE" && row.cancelAtPeriodEnd,
      ...(row.currentPeriodEnd ? { subscriptionRenewsAt: row.currentPeriodEnd } : {}),
    },
  });
}

// Pending cancellations whose paid period already ended are closed (no webhook needed).
export async function expireLapsed(userId: string, now = new Date()) {
  const lapsed = await prisma.subscription.findMany({
    where: {
      userId,
      status: "ACTIVE",
      cancelAtPeriodEnd: true,
      OR: [{ currentPeriodEnd: null }, { currentPeriodEnd: { lte: now } }],
    },
  });
  for (const row of lapsed) {
    await prisma.$transaction(async (tx) => {
      const { count } = await tx.subscription.updateMany({
        where: { id: row.id, status: "ACTIVE", cancelAtPeriodEnd: true },
        data: { status: "CANCELED" },
      });
      if (count) await applyToUser(tx, { ...row, status: "CANCELED" });
    });
  }
}

const addMonth = (d: Date) => {
  const next = new Date(d);
  next.setUTCMonth(next.getUTCMonth() + 1);
  return next;
};
const parseDate = (value: string | null | undefined) => {
  if (!value) return null;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
};

// End of the period the member has paid for: Mercado Pago's next charge date, capped at a
// month (plus grace) after the last approved charge, and never earlier than what we
// already granted (a paid period is not taken back).
export function mercadoPagoPeriodEnd(p: MpPreapproval, stored: Date | null, now = new Date()) {
  const next = parseDate(p.next_payment_date);
  const last = parseDate(p.summarized?.last_charged_date);
  const cap = last ? new Date(addMonth(last).getTime() + PAYMENT_GRACE_MS) : null;
  let end = next && cap ? (next < cap ? next : cap) : next ?? cap;
  if (!end) end = stored ?? addMonth(now);
  return stored && stored > end ? stored : end;
}

export type MpNextState =
  | { kind: "ignore"; reason: string }
  | { kind: "update"; status: SubscriptionStatus; currentPeriodEnd: Date | null; cancelAtPeriodEnd: boolean; cancelAtProvider: boolean };

// Next local state of a Mercado Pago subscription from the preapproval as Mercado Pago
// reports it now (never from a webhook payload).
export function mercadoPagoNextState(
  row: Subscription,
  p: MpPreapproval | null,
  opts: { approvedPayment?: boolean } = {},
  now = new Date()
): MpNextState {
  const endOfPeriod = (): MpNextState => {
    if (row.status === "PENDING" || row.status === "PAST_DUE" || row.status === "CANCELED") {
      return { kind: "update", status: "CANCELED", currentPeriodEnd: row.currentPeriodEnd, cancelAtPeriodEnd: false, cancelAtProvider: false };
    }
    // Canceled or paused outside our cancel endpoint: the member keeps the paid period.
    const live = Boolean(row.currentPeriodEnd && row.currentPeriodEnd > now);
    return {
      kind: "update",
      status: live ? "ACTIVE" : "CANCELED",
      currentPeriodEnd: row.currentPeriodEnd,
      cancelAtPeriodEnd: live,
      cancelAtProvider: false,
    };
  };

  if (!p) return endOfPeriod();
  if (p.external_reference !== row.id) return { kind: "ignore", reason: "external_reference" };
  if (!hasEliteTerms(p)) return { kind: "ignore", reason: "terms" };

  switch (p.status) {
    case "authorized": {
      // A subscription we closed (replaced checkout or member cancel) must not bill again.
      if (row.status === "CANCELED" || row.cancelAtPeriodEnd) {
        return { kind: "update", status: row.status as SubscriptionStatus, currentPeriodEnd: row.currentPeriodEnd, cancelAtPeriodEnd: row.cancelAtPeriodEnd, cancelAtProvider: true };
      }
      const charged = (p.summarized?.charged_quantity ?? 0) >= 1 || Boolean(opts.approvedPayment);
      if (!charged) {
        // Authorized but the first charge is not approved yet: no Elite until it is.
        return { kind: "update", status: row.status as SubscriptionStatus, currentPeriodEnd: row.currentPeriodEnd, cancelAtPeriodEnd: false, cancelAtProvider: false };
      }
      const end = mercadoPagoPeriodEnd(p, row.currentPeriodEnd, now);
      return { kind: "update", status: end > now ? "ACTIVE" : "PAST_DUE", currentPeriodEnd: end, cancelAtPeriodEnd: false, cancelAtProvider: false };
    }
    case "pending":
      return { kind: "update", status: row.status as SubscriptionStatus, currentPeriodEnd: row.currentPeriodEnd, cancelAtPeriodEnd: row.cancelAtPeriodEnd, cancelAtProvider: false };
    case "paused":
    case "cancelled":
      return endOfPeriod();
    default:
      return { kind: "ignore", reason: "status" };
  }
}

export type MpSyncResult = { row: Subscription; ignored?: string };

// Re-reads the preapproval from Mercado Pago and saves its state, with the row locked so
// concurrent or repeated notifications are applied one at a time (each one from a fresh
// read). Idempotent: the same Mercado Pago state always produces the same row.
export async function syncMercadoPagoSubscription(id: string, opts: { approvedPayment?: boolean } = {}): Promise<MpSyncResult> {
  const result = await prisma.$transaction(async (tx) => {
    const row = await lockRow(tx, id);
    if (!row.providerSubscriptionId) return { row, ignored: "no_preapproval", cancelAtProvider: false };
    const p = await getPreapproval(row.providerSubscriptionId);
    const next = mercadoPagoNextState(row, p, opts);
    if (next.kind === "ignore") return { row, ignored: next.reason, cancelAtProvider: false };
    const updated = await tx.subscription.update({
      where: { id: row.id },
      data: { status: next.status, currentPeriodEnd: next.currentPeriodEnd, cancelAtPeriodEnd: next.cancelAtPeriodEnd },
    });
    await applyToUser(tx, updated);
    return { row: updated, cancelAtProvider: next.cancelAtProvider && p?.status === "authorized" };
  }, SYNC_TX_OPTIONS).catch((err) => {
    // Reopening a lapsed (PAST_DUE) subscription while the member already opened another.
    if (isUniqueViolation(err)) return { row: null as Subscription | null, ignored: "another_open", cancelAtProvider: true };
    throw err;
  });

  if (result.cancelAtProvider) {
    const row = result.row ?? (await prisma.subscription.findUniqueOrThrow({ where: { id } }));
    // Ids only in the logs.
    console.warn("[elite] Mercado Pago reporta autorizada una suscripción cerrada; se cancela", { subscription: row.id });
    if (row.providerSubscriptionId) await cancelPreapproval(row.providerSubscriptionId);
    return { row, ignored: result.ignored ?? "closed" };
  }
  return { row: result.row as Subscription, ignored: result.ignored };
}

export type CancelResult = { status: SubscriptionStatus; cancelAtPeriodEnd: boolean; activeUntil: Date | null };

// End-of-period cancel for Mercado Pago. Mercado Pago only cancels immediately, so the
// preapproval is canceled now (no further charges) and Elite stays until currentPeriodEnd
// in our database. A pending checkout is simply closed.
export async function cancelMercadoPagoSubscription(id: string, now = new Date()): Promise<CancelResult> {
  return prisma.$transaction(async (tx) => {
    const row = await lockRow(tx, id);
    if (row.status === "ACTIVE" && row.cancelAtPeriodEnd) {
      return { status: "ACTIVE", cancelAtPeriodEnd: true, activeUntil: row.currentPeriodEnd };
    }
    if (row.status !== "ACTIVE" && row.status !== "PENDING") {
      return { status: row.status as SubscriptionStatus, cancelAtPeriodEnd: false, activeUntil: null };
    }
    let current = row;
    if (row.providerSubscriptionId) {
      const p = await getPreapproval(row.providerSubscriptionId);
      const next = mercadoPagoNextState(row, p, {}, now);
      if (next.kind === "update") {
        current = { ...row, status: next.status, currentPeriodEnd: next.currentPeriodEnd, cancelAtPeriodEnd: next.cancelAtPeriodEnd };
      }
      if (p && (p.status === "authorized" || p.status === "pending" || p.status === "paused")) {
        await cancelPreapproval(row.providerSubscriptionId);
      }
    }
    const keeps = current.status === "ACTIVE" && Boolean(current.currentPeriodEnd && current.currentPeriodEnd > now);
    const updated = await tx.subscription.update({
      where: { id: row.id },
      data: {
        status: keeps ? "ACTIVE" : "CANCELED",
        cancelAtPeriodEnd: keeps,
        currentPeriodEnd: current.currentPeriodEnd,
      },
    });
    await applyToUser(tx, updated);
    return { status: updated.status as SubscriptionStatus, cancelAtPeriodEnd: keeps, activeUntil: keeps ? updated.currentPeriodEnd : null };
  }, SYNC_TX_OPTIONS);
}

// Mirrors the member's Stripe subscription (kept on User by the Stripe flow) into the
// Subscription table, so the one-open-subscription rule also covers Stripe. Called after
// every change the Stripe flow makes to a member.
export async function mirrorStripeUser(userId: string) {
  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user?.stripeSubscriptionId) return;
  const status: SubscriptionStatus =
    user.subscriptionStatus === "ACTIVE" ? "ACTIVE" : user.subscriptionStatus === "PAST_DUE" ? "PAST_DUE" : "CANCELED";
  const data = {
    status,
    currentPeriodEnd: user.subscriptionRenewsAt,
    cancelAtPeriodEnd: status === "ACTIVE" && user.subscriptionCancelAtPeriodEnd,
  };
  const subscriptionId = user.stripeSubscriptionId;
  try {
    await prisma.$transaction(async (tx) => {
      if (status === "ACTIVE") {
        // The Stripe flow kept this subscription; other Stripe subscriptions of the member are over.
        await tx.subscription.updateMany({
          where: { userId, provider: "STRIPE", status: { in: OPEN_STATUSES }, providerSubscriptionId: { not: null, notIn: [subscriptionId] } },
          data: { status: "CANCELED", cancelAtPeriodEnd: false },
        });
      }
      const existing = await tx.subscription.findUnique({
        where: { provider_providerSubscriptionId: { provider: "STRIPE", providerSubscriptionId: subscriptionId } },
      });
      if (existing) {
        await tx.subscription.update({ where: { id: existing.id }, data });
        return;
      }
      const pending = status === "ACTIVE"
        ? await tx.subscription.findFirst({ where: { userId, provider: "STRIPE", status: "PENDING", providerSubscriptionId: null } })
        : null;
      if (pending) {
        await tx.subscription.update({ where: { id: pending.id }, data: { ...data, providerSubscriptionId: subscriptionId } });
      } else {
        await tx.subscription.create({ data: { ...data, userId, provider: "STRIPE", providerSubscriptionId: subscriptionId } });
      }
    });
  } catch (err) {
    if (!isUniqueViolation(err)) throw err;
    // Another provider's subscription is open: the Stripe flow refuses or refunds duplicates
    // before getting here, so this only logs ids for manual review.
    console.error("[elite] Suscripción de Stripe activa con otra suscripción abierta", { user: userId, subscription: subscriptionId });
  }
}

// prisma.user.update for the Stripe flow, followed by the mirror into Subscription.
export async function updateStripeUser(args: { where: { id: string }; data: Prisma.UserUpdateInput }) {
  const user = await prisma.user.update(args);
  await mirrorStripeUser(args.where.id);
  return user;
}
