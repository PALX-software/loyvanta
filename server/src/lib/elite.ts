import { Prisma } from "@prisma/client";

// One rule for "this member has Elite right now", used by points crediting, the wallet,
// the subscription status and the assistant. Elite always needs a paid-through date
// (subscriptionRenewsAt) that has not passed:
// - a pending cancellation keeps Elite only until subscriptionRenewsAt (end of the paid
//   period), even if the provider's final webhook never arrives;
// - a renewing subscription keeps Elite until subscriptionRenewsAt plus a short grace for
//   the provider's renewal charge. If no renewal is ever confirmed (lost webhooks, provider
//   down) Elite and its 2x end there instead of lasting forever.
export const ELITE_RENEWAL_GRACE_MS = 3 * 24 * 60 * 60 * 1000;

export type EliteFields = {
  subscriptionStatus: string;
  subscriptionCancelAtPeriodEnd: boolean;
  subscriptionRenewsAt: Date | null;
};

const renewalCutoff = (now: Date) => new Date(now.getTime() - ELITE_RENEWAL_GRACE_MS);

export function eliteWhere(now: Date = new Date()): Prisma.UserWhereInput {
  return {
    subscriptionStatus: "ACTIVE",
    OR: [
      { subscriptionCancelAtPeriodEnd: false, subscriptionRenewsAt: { gt: renewalCutoff(now) } },
      { subscriptionCancelAtPeriodEnd: true, subscriptionRenewsAt: { gt: now } },
    ],
  };
}

// Exact complement of eliteWhere, written out explicitly: NOT(eliteWhere) is NULL in SQL
// when subscriptionRenewsAt is NULL, which would match neither branch of the 2x credit.
export function notEliteWhere(now: Date = new Date()): Prisma.UserWhereInput {
  return {
    OR: [
      { subscriptionStatus: { not: "ACTIVE" } },
      { subscriptionRenewsAt: null },
      { subscriptionCancelAtPeriodEnd: false, subscriptionRenewsAt: { lte: renewalCutoff(now) } },
      { subscriptionCancelAtPeriodEnd: true, subscriptionRenewsAt: { lte: now } },
    ],
  };
}

export function isEliteNow(user: EliteFields, now: Date = new Date()) {
  if (user.subscriptionStatus !== "ACTIVE" || !user.subscriptionRenewsAt) return false;
  const end = user.subscriptionRenewsAt.getTime();
  return user.subscriptionCancelAtPeriodEnd ? end > now.getTime() : end > renewalCutoff(now).getTime();
}
