import { Prisma } from "@prisma/client";

// One rule for "this member has Elite right now", used by points crediting, the wallet,
// the subscription status and the assistant. A pending cancellation keeps Elite only
// until subscriptionRenewsAt (end of the paid period), even if Stripe's final
// customer.subscription.deleted webhook never arrives.
export type EliteFields = {
  subscriptionStatus: string;
  subscriptionCancelAtPeriodEnd: boolean;
  subscriptionRenewsAt: Date | null;
};

export function eliteWhere(now: Date = new Date()): Prisma.UserWhereInput {
  return {
    subscriptionStatus: "ACTIVE",
    OR: [{ subscriptionCancelAtPeriodEnd: false }, { subscriptionRenewsAt: { gt: now } }],
  };
}

export function isEliteNow(user: EliteFields, now: Date = new Date()) {
  if (user.subscriptionStatus !== "ACTIVE") return false;
  if (!user.subscriptionCancelAtPeriodEnd) return true;
  return Boolean(user.subscriptionRenewsAt && user.subscriptionRenewsAt.getTime() > now.getTime());
}
