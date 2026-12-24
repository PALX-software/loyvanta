import { randomBytes } from "node:crypto";
import { Prisma } from "@prisma/client";
import { lockMemberPurchases } from "./fraud";
import { prisma } from "./prisma";

/**
 * A closed account keeps its row, without personal data, because purchases, redemptions and
 * alerts of the plaza point to it. This reserved domain (RFC 2606) marks it: no migration needed.
 */
const CLOSED_EMAIL_DOMAIN = "@cuenta-eliminada.invalid";

/** Members with an open account: use it wherever members are counted. */
export const OPEN_ACCOUNT = { NOT: { email: { endsWith: CLOSED_EMAIL_DOMAIN } } } satisfies Prisma.UserWhereInput;

/** The account may still have an old subscription, or a customer record at the payment provider. */
export class OpenSubscriptionError extends Error {}

/** The account was closed while the operation was on its way. */
export class ClosedAccountError extends Error {}

/** Nobody can register with the domain that marks closed accounts. */
export const isReservedEmail = (email: string) => email.toLowerCase().endsWith(CLOSED_EMAIL_DOMAIN);

/** Whether the account is still open. Locks its row, so it cannot be closed until `tx` ends. */
export async function lockOpenAccount(tx: Prisma.TransactionClient, userId: string) {
  const rows = await tx.$queryRaw<{ email: string }[]>`SELECT email FROM "User" WHERE id = ${userId} FOR UPDATE`;
  return rows.length > 0 && !rows[0].email.endsWith(CLOSED_EMAIL_DOMAIN);
}

/**
 * Closes a member's account for good: removes name, e-mail, code, password, balance and
 * assistant conversations, cancels unused coupons and ends every session. The same e-mail can
 * register again and starts from zero. Returns false if it was already closed,
 * or if the account no longer matches `stillApplies` (it was used in the meantime).
 */
export async function closeMemberAccount(plazaId: string, userId: string, stillApplies?: Prisma.UserWhereInput) {
  return prisma.$transaction(
    async (tx) => {
      // Same order as a purchase: its lock first, then the member's row.
      await lockMemberPurchases(tx, userId);
      if (!(await lockOpenAccount(tx, userId))) return false;
      if (stillApplies && !(await tx.user.count({ where: { AND: [{ id: userId }, stillApplies] } }))) return false;
      // Members are not charged any more, but a subscription from before could still renew, and the
      // payment provider keeps the name and e-mail of its customer: support closes both first.
      const charging = await tx.user.findFirst({
        where: {
          id: userId,
          OR: [
            { stripeSubscriptionId: { not: null } },
            { stripeCustomerId: { not: null } },
            { subscriptions: { some: { status: { in: ["PENDING", "ACTIVE", "PAST_DUE"] } } } },
          ],
        },
        select: { id: true },
      });
      if (charging) throw new OpenSubscriptionError();

      await tx.assistantRun.deleteMany({ where: { plazaId, role: "user", actorId: userId } });
      await tx.userCoupon.updateMany({ where: { plazaId, userId, status: "ACTIVE" }, data: { status: "CANCELED" } });
      await tx.user.update({
        where: { id: userId, plazaId },
        data: {
          name: "Cuenta eliminada",
          email: userId + CLOSED_EMAIL_DOMAIN,
          // Lower case: stores look codes up in upper case, so no purchase can be credited to it.
          memberCode: `baja-${randomBytes(6).toString("hex")}`,
          passwordHash: "!", // not a bcrypt hash: no password matches it
          passwordChangedAt: new Date(), // revokes every session
          points: 0,
          tier: "SILVER",
          subscriptionStatus: "NONE",
          subscriptionRenewsAt: null,
          subscriptionCancelAtPeriodEnd: false,
        },
      });
      return true;
    },
    { maxWait: 10_000, timeout: 20_000 }
  );
}
