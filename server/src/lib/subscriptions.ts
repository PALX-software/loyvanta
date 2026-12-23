import { Prisma, Subscription } from "@prisma/client";
import { prisma } from "./prisma";
import { ELITE_RENEWAL_GRACE_MS } from "./elite";
import {
  cancelPreapproval,
  getPreapproval,
  hasEliteTerms,
  isPermanentRefundError,
  listPreapprovalPayments,
  MpPreapproval,
  refundPayment,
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
// Grace after the end of a paid period, for the provider's renewal charge and retries.
export const PAYMENT_GRACE_MS = ELITE_RENEWAL_GRACE_MS;
// Mercado Pago is never called while a row is locked: its state is read first, and then
// applied under the lock only if the row did not change meanwhile (else read again).
const SYNC_ATTEMPTS = 3;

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

async function lockUser(tx: Tx, userId: string) {
  await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${userId} FOR UPDATE`;
}

// Where a change to the member's Elite columns comes from.
type EliteSource =
  | { provider: "MERCADOPAGO"; rowId: string }
  // subscriptionId: the Stripe subscription the change is about.
  | { provider: "STRIPE"; subscriptionId: string | null };

// The single writer of the member's effective Elite state (User.subscriptionStatus,
// subscriptionRenewsAt, subscriptionCancelAtPeriodEnd and stripeSubscriptionId). With the
// member's row locked, it applies the change only if it comes from the member's current
// subscription:
// - another open (PENDING or ACTIVE) subscription of the member, of another provider or
//   (for Mercado Pago) another row, always wins;
// - a Stripe change must be about User.stripeSubscriptionId. A different subscription
//   (or none stored, e.g. after switching to Mercado Pago) may only claim the member when
//   Stripe reports it live (the Stripe flow decided to keep it), or when it closes the
//   member's own pending Stripe checkout.
// Returns whether the change was applied. Late, repeated or out-of-order provider events
// therefore cannot take Elite away from a member paying with the other provider.
export async function writeUserElite(tx: Tx, userId: string, source: EliteSource, data: Prisma.UserUpdateInput): Promise<boolean> {
  await lockUser(tx, userId);
  const user = await tx.user.findUnique({ where: { id: userId }, select: { stripeSubscriptionId: true } });
  if (!user) return false;
  const open = await tx.subscription.findMany({ where: { userId, status: { in: OPEN_STATUSES } }, select: { id: true, provider: true, status: true, providerSubscriptionId: true } });

  if (source.provider === "MERCADOPAGO") {
    if (open.some((o) => o.id !== source.rowId)) return false;
  } else {
    if (open.some((o) => o.provider !== "STRIPE")) return false;
    if (user.stripeSubscriptionId !== source.subscriptionId) {
      const claims = source.subscriptionId !== null && data.stripeSubscriptionId === source.subscriptionId;
      if (!claims) return false;
      const live = data.subscriptionStatus === "ACTIVE";
      const ownPendingCheckout = user.stripeSubscriptionId === null
        && open.some((o) => o.provider === "STRIPE" && o.status === "PENDING" && o.providerSubscriptionId === null);
      if (!live && !ownPendingCheckout) return false;
    }
  }
  await tx.user.update({ where: { id: userId }, data });
  return true;
}

// Writes the member's effective Elite state from one Mercado Pago subscription (see
// writeUserElite). A PENDING checkout changes nothing.
async function applyToUser(tx: Tx, row: Subscription) {
  if (row.status === "PENDING") return;
  await writeUserElite(tx, row.userId, { provider: "MERCADOPAGO", rowId: row.id }, {
    subscriptionStatus: row.status,
    subscriptionCancelAtPeriodEnd: row.status === "ACTIVE" && row.cancelAtPeriodEnd,
    ...(row.currentPeriodEnd ? { subscriptionRenewsAt: row.currentPeriodEnd } : {}),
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

// Same day of the next month, clamped to that month's last day (Jan 31 -> Feb 28/29).
export const addMonth = (d: Date) => {
  const next = new Date(d);
  const day = next.getUTCDate();
  next.setUTCDate(1);
  next.setUTCMonth(next.getUTCMonth() + 1);
  const lastDay = new Date(Date.UTC(next.getUTCFullYear(), next.getUTCMonth() + 1, 0)).getUTCDate();
  next.setUTCDate(Math.min(day, lastDay));
  return next;
};
const parseDate = (value: string | null | undefined) => {
  if (!value) return null;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
};

// End of the period the member has paid for: Mercado Pago's next charge date, capped at a
// month after the last approved charge, and never earlier than what we already granted (a
// paid period is not taken back). The renewal grace is added once, later (the row stays
// ACTIVE and isEliteNow keeps Elite until this date plus PAYMENT_GRACE_MS), so Elite lasts
// at most a month and 3 days after the last approved charge.
export function mercadoPagoPeriodEnd(p: MpPreapproval, stored: Date | null, now = new Date()) {
  const next = parseDate(p.next_payment_date);
  const last = parseDate(p.summarized?.last_charged_date);
  const cap = last ? addMonth(last) : null;
  let end = next && cap ? (next < cap ? next : cap) : next ?? cap;
  if (!end) end = stored ?? addMonth(now);
  return stored && stored > end ? stored : end;
}

export type MpNextState =
  | { kind: "ignore"; reason: string }
  | { kind: "update"; status: SubscriptionStatus; currentPeriodEnd: Date | null; cancelAtPeriodEnd: boolean; cancelAtProvider: boolean; wrongTerms?: boolean };

// Mercado Pago statuses in which a preapproval can still charge (or be authorized and charge).
const BILLABLE_PREAPPROVAL = new Set(["authorized", "pending", "paused"]);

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
  if (!hasEliteTerms(p)) {
    // Our preapproval, but with other terms (e.g. the old $199 price without IVA): it never
    // grants Elite and must not keep charging, so it is closed and canceled in Mercado Pago.
    // A period already paid under the right terms is kept until it ends (Elite is never
    // taken back); charges that never granted Elite are refunded by the sync.
    const live = row.status === "ACTIVE" && Boolean(row.currentPeriodEnd && row.currentPeriodEnd > now);
    return {
      kind: "update",
      status: live ? "ACTIVE" : "CANCELED",
      currentPeriodEnd: row.currentPeriodEnd,
      cancelAtPeriodEnd: live,
      cancelAtProvider: BILLABLE_PREAPPROVAL.has(p.status),
      wrongTerms: true,
    };
  }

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
      // The renewal is charged on (or a little after) the end date: within the grace the
      // subscription stays active, so a renewal on time never leaves a gap without Elite.
      const active = end.getTime() + PAYMENT_GRACE_MS > now.getTime();
      return { kind: "update", status: active ? "ACTIVE" : "PAST_DUE", currentPeriodEnd: end, cancelAtPeriodEnd: false, cancelAtProvider: false };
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

// A charged preapproval of a subscription that never granted Elite, already canceled in
// Mercado Pago, is only flagged for a person if a charge is still unrefunded: an approved
// payment remains, or Mercado Pago lists no payment at all (nothing shows it was refunded).
// After our own automatic refund and cancellation it is not flagged again. Ids only.
async function logCanceledChargeReview(subscription: string, preapproval: string | null) {
  let pending: string[] | null = null;
  if (preapproval) {
    try {
      const { approved, refunded } = await listPreapprovalPayments(preapproval);
      // Every listed charge refunded: nothing left to review.
      if (!approved.length && refunded.length) return;
      pending = approved;
    } catch {
      // Mercado Pago could not be read: flag it, to be safe.
      pending = null;
    }
  }
  console.error("[elite] Preapproval cancelada con cobros y sin Elite; verificar a mano que el cobro esté reembolsado", {
    subscription,
    preapproval,
    ...(pending?.length ? { payments: pending } : {}),
  });
}

export type MpSyncResult = { row: Subscription; ignored?: string; refunded?: boolean };
export type MpSyncOptions = { approvedPayment?: boolean; paymentId?: string };

type SyncOutcome =
  | { stale: Subscription }
  | { row: Subscription | null; ignored?: string; cancelAtProvider: boolean; refund: boolean; review?: boolean };

const sameState = (a: Subscription, b: Subscription) =>
  a.status === b.status
  && a.cancelAtPeriodEnd === b.cancelAtPeriodEnd
  && a.providerSubscriptionId === b.providerSubscriptionId
  && (a.currentPeriodEnd?.getTime() ?? null) === (b.currentPeriodEnd?.getTime() ?? null);

// Re-reads the preapproval from Mercado Pago and saves its state. Mercado Pago is read
// outside any transaction; the row is then locked and the new state written only if the
// row still is what that read was based on. Otherwise (a concurrent sync or cancel won)
// Mercado Pago is read again, a few times, before answering "busy". Idempotent: the same
// Mercado Pago state always produces the same row.
export async function syncMercadoPagoSubscription(id: string, opts: MpSyncOptions = {}): Promise<MpSyncResult> {
  let snapshot = await prisma.subscription.findUniqueOrThrow({ where: { id } });
  for (let attempt = 0; attempt < SYNC_ATTEMPTS; attempt += 1) {
    if (!snapshot.providerSubscriptionId) return { row: snapshot, ignored: "no_preapproval" };
    const p = await getPreapproval(snapshot.providerSubscriptionId);
    const base = snapshot;
    const result = await prisma.$transaction(async (tx): Promise<SyncOutcome> => {
      const row = await lockRow(tx, id);
      if (!sameState(row, base)) return { stale: row };
      const next = mercadoPagoNextState(row, p, opts);
      if (next.kind === "ignore") return { row, ignored: next.reason, cancelAtProvider: false, refund: false };
      // A charge approved for a subscription we had already closed without ever granting
      // Elite (a replaced or abandoned checkout paid late): the member got nothing for it.
      // Known from the approved payment's notification, or from the preapproval's own
      // notification when Mercado Pago reports it authorized and charged (that one carries
      // no payment id: it is looked up after the transaction).
      // A preapproval with other terms never granted Elite unless the row had a paid period.
      const wrongTerms = Boolean(next.wrongTerms);
      const neverGranted = (row.status === "CANCELED" || wrongTerms) && !row.currentPeriodEnd;
      const charges = (p?.summarized?.charged_quantity ?? 0) >= 1;
      const chargedPreapproval = (p?.status === "authorized" || (wrongTerms && p?.status === "paused")) && charges;
      const refund = neverGranted && Boolean((opts.approvedPayment && opts.paymentId) || (!opts.approvedPayment && chargedPreapproval));
      // Charged but already canceled in Mercado Pago: no refund is attempted from here.
      const review = !refund && neverGranted && p?.status === "cancelled" && (p.summarized?.charged_quantity ?? 0) >= 1;
      const updated = await tx.subscription.update({
        where: { id: row.id },
        data: { status: next.status, currentPeriodEnd: next.currentPeriodEnd, cancelAtPeriodEnd: next.cancelAtPeriodEnd },
      });
      await applyToUser(tx, updated);
      const cancelAtProvider = next.cancelAtProvider && (wrongTerms || p?.status === "authorized");
      return { row: updated, ignored: wrongTerms ? "terms" : undefined, cancelAtProvider, refund, review };
    }).catch((err): SyncOutcome => {
      // Reopening a lapsed (PAST_DUE) subscription while the member already opened another.
      if (isUniqueViolation(err)) return { row: null, ignored: "another_open", cancelAtProvider: true, refund: false };
      throw err;
    });

    if ("stale" in result) {
      snapshot = result.stale;
      continue;
    }
    if (result.review) await logCanceledChargeReview(result.row?.id ?? id, result.row?.providerSubscriptionId ?? null);
    if (!result.cancelAtProvider && !result.refund) return { row: result.row as Subscription, ignored: result.ignored };

    const row = result.row ?? (await prisma.subscription.findUniqueOrThrow({ where: { id } }));
    // The refund goes first and the preapproval is canceled only after it is settled (or
    // logged for review): if the refund throws, the preapproval is still authorized, so
    // Mercado Pago's retry of the notification evaluates (and refunds) it again.
    let refunded: boolean | undefined;
    if (result.refund) {
      // Same idempotency key (elite-refund:{paymentId}) whichever notification gets here
      // first, so the payment is never refunded twice. Only an approved payment's own id
      // is used; any other notification (e.g. of a rejected retry) looks the payment up.
      let paymentId: string | null = null;
      let alreadyRefunded = false;
      if (opts.approvedPayment && opts.paymentId) {
        paymentId = opts.paymentId;
      } else if (row.providerSubscriptionId) {
        const { approved, refunded: refundedIds } = await listPreapprovalPayments(row.providerSubscriptionId);
        paymentId = approved[0] ?? null;
        // No approved charge left but a refunded one: an earlier delivery already refunded
        // it (e.g. the refund went through and the cancellation failed); only cancel now.
        alreadyRefunded = !paymentId && refundedIds.length > 0;
        if (approved.length > 1) {
          console.error("[elite] Varios cobros aprobados sin Elite; se reembolsa el último y los anteriores se reembolsarán en la siguiente notificación o a mano", {
            subscription: row.id,
            preapproval: row.providerSubscriptionId,
            payments: approved.slice(1),
          });
        }
      }
      if (alreadyRefunded) {
        refunded = true;
      } else if (!paymentId) {
        console.error("[elite] Cobro aprobado sin Elite y sin pago identificable; revisar y reembolsar a mano", {
          subscription: row.id,
          preapproval: row.providerSubscriptionId ?? null,
        });
        refunded = false;
      } else {
        let refund: Awaited<ReturnType<typeof refundPayment>> = null;
        let rejected = false;
        try {
          refund = await refundPayment(paymentId);
        } catch (err) {
          // Network errors, timeouts and 5xx are retried (the preapproval stays authorized
          // and Mercado Pago repeats the notification). A refund refused for good must not
          // keep the preapproval alive, or the next monthly charge would go through.
          if (!isPermanentRefundError(err)) throw err;
          console.error("[elite] Mercado Pago rechazó el reembolso; se cancela la suscripción y el cobro se revisa y reembolsa a mano", {
            subscription: row.id,
            payment: paymentId,
            status: (err as { status?: number }).status ?? null,
          });
          rejected = true;
        }
        if (refund) console.warn("[elite] Cobro de Mercado Pago sin Elite reembolsado", { subscription: row.id, payment: paymentId });
        else if (!rejected) console.error("[elite] Mercado Pago no encontró el pago a reembolsar; revisar a mano", { subscription: row.id, payment: paymentId });
        refunded = Boolean(refund);
      }
    }
    if (result.cancelAtProvider) {
      // Ids only in the logs.
      if (result.ignored === "terms") console.warn("[elite] Preapproval de Mercado Pago con otro monto o periodicidad; se cancela", { subscription: row.id });
      else console.warn("[elite] Mercado Pago reporta autorizada una suscripción cerrada; se cancela", { subscription: row.id });
      if (row.providerSubscriptionId) await cancelPreapproval(row.providerSubscriptionId);
    }
    if (result.refund) return { row, ignored: result.ignored ?? "closed", refunded };
    if (opts.approvedPayment) {
      // A charge after the member's own cancellation (or on a reopened subscription):
      // left for a person to review, never refunded automatically.
      console.error("[elite] Cobro aprobado de una suscripción cerrada; revisar y reembolsar a mano si procede", {
        subscription: row.id,
        payment: opts.paymentId ?? null,
      });
    }
    return { row, ignored: result.ignored ?? "closed" };
  }
  return { row: snapshot, ignored: "busy" };
}

// A pending Mercado Pago checkout that has to give way (the member chose another payment,
// or Stripe completed a payment meanwhile): re-read it first, since it may have just been
// paid, then cancel the preapproval in Mercado Pago and close the row.
export async function closeMercadoPagoPending(id: string): Promise<{ result: "closed" | "active" | "not_pending"; row: Subscription }> {
  const { row } = await syncMercadoPagoSubscription(id);
  if (row.status === "ACTIVE") return { result: "active", row };
  if (row.status !== "PENDING") return { result: "not_pending", row };
  if (row.providerSubscriptionId) await cancelPreapproval(row.providerSubscriptionId);
  await prisma.subscription.updateMany({ where: { id, status: "PENDING" }, data: { status: "CANCELED" } });
  return { result: "closed", row: await prisma.subscription.findUniqueOrThrow({ where: { id } }) };
}

export type CancelResult = { status: SubscriptionStatus; cancelAtPeriodEnd: boolean; activeUntil: Date | null };

const cancelOutcome = (row: Subscription): CancelResult => {
  if (row.status === "ACTIVE" && row.cancelAtPeriodEnd) return { status: "ACTIVE", cancelAtPeriodEnd: true, activeUntil: row.currentPeriodEnd };
  return { status: row.status as SubscriptionStatus, cancelAtPeriodEnd: false, activeUntil: null };
};

// End-of-period cancel for Mercado Pago. Mercado Pago only cancels immediately, so the
// preapproval is canceled now (no further charges) and Elite stays until currentPeriodEnd
// in our database. A pending checkout is simply closed. Mercado Pago is read and the
// preapproval canceled before the row is locked; the lock only covers our own write.
export async function cancelMercadoPagoSubscription(id: string, now = new Date()): Promise<CancelResult> {
  const snapshot = await prisma.subscription.findUniqueOrThrow({ where: { id } });
  if (snapshot.status === "ACTIVE" && snapshot.cancelAtPeriodEnd) return cancelOutcome(snapshot);
  if (snapshot.status !== "ACTIVE" && snapshot.status !== "PENDING") return cancelOutcome(snapshot);

  let current = snapshot;
  if (snapshot.providerSubscriptionId) {
    const p = await getPreapproval(snapshot.providerSubscriptionId);
    const next = mercadoPagoNextState(snapshot, p, {}, now);
    if (next.kind === "update") {
      current = { ...snapshot, status: next.status, currentPeriodEnd: next.currentPeriodEnd, cancelAtPeriodEnd: next.cancelAtPeriodEnd };
    }
    if (p && (p.status === "authorized" || p.status === "pending" || p.status === "paused")) {
      await cancelPreapproval(snapshot.providerSubscriptionId);
    }
  }

  return prisma.$transaction(async (tx) => {
    const row = await lockRow(tx, id);
    // A concurrent sync or cancel changed the row meanwhile: its state is fresher than
    // our read. The preapproval is canceled either way.
    const base = sameState(row, snapshot) ? current : row;
    if (base.status === "ACTIVE" && base.cancelAtPeriodEnd) return cancelOutcome(base);
    if (base.status !== "ACTIVE" && base.status !== "PENDING") return cancelOutcome(base);
    const keeps = base.status === "ACTIVE" && Boolean(base.currentPeriodEnd && base.currentPeriodEnd > now);
    const updated = await tx.subscription.update({
      where: { id: row.id },
      data: {
        status: keeps ? "ACTIVE" : "CANCELED",
        cancelAtPeriodEnd: keeps,
        currentPeriodEnd: base.currentPeriodEnd,
      },
    });
    await applyToUser(tx, updated);
    return { status: updated.status as SubscriptionStatus, cancelAtPeriodEnd: keeps, activeUntil: keeps ? updated.currentPeriodEnd : null };
  });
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

// Elite changes from the Stripe flow, about one Stripe subscription: applied through
// writeUserElite (so only when that subscription is the member's current one), then
// mirrored into Subscription. Returns whether the change was applied.
export async function updateStripeUser(
  args: { where: { id: string }; data: Prisma.UserUpdateInput },
  subscriptionId: string | null
): Promise<boolean> {
  const userId = args.where.id;
  const applied = await prisma.$transaction((tx) => writeUserElite(tx, userId, { provider: "STRIPE", subscriptionId }, args.data));
  if (!applied) {
    // Ids only in the logs.
    console.warn("[elite] Cambio de Stripe ignorado: no es la suscripción actual del miembro", { user: userId, subscription: subscriptionId });
    return false;
  }
  await mirrorStripeUser(userId);
  return true;
}

// The member's Stripe customer id is not Elite state: it is saved directly.
export async function setStripeCustomer(userId: string, customerId: string) {
  await prisma.user.update({ where: { id: userId }, data: { stripeCustomerId: customerId } });
}
