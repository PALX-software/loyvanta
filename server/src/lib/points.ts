import { createHash } from "node:crypto";
import { Prisma } from "@prisma/client";
import { prisma } from "./prisma";
import { tierForPoints } from "./tiers";

interface AwardOptions {
  storeId?: string;
  // Purchase amount and optional unique receipt number from the retailer.
  amountSpent?: number;
  ticketReference?: string;
  // Purchases earn the Loyvanta Elite multiplier; check-ins and other credits do not.
  purchase?: boolean;
}

export const MAX_POINTS = 2_147_483_647; // Prisma Int / PostgreSQL integer
export const ELITE_PURCHASE_MULTIPLIER = 2;
export const ELITE_ACTIVE_STATUS = "ACTIVE";
export class BalanceLimitError extends Error {}
export class InactiveStoreError extends Error {}

type Tx = Prisma.TransactionClient;

// Credits the user's balance in a single conditional UPDATE per multiplier, so the
// Elite decision and the increment use the same row version (no read-then-write).
async function creditBalance(tx: Tx, userId: string, base: number, purchase: boolean) {
  // A concurrent subscription change between the two statements can make both miss
  // without the balance being at its limit; re-evaluate a few times before giving up.
  for (let attempt = 0; attempt < 3; attempt++) {
    if (purchase) {
      const elite = base * ELITE_PURCHASE_MULTIPLIER;
      const updated = await tx.user.updateMany({
        where: { id: userId, subscriptionStatus: ELITE_ACTIVE_STATUS, points: { lte: MAX_POINTS - elite } },
        data: { points: { increment: elite } },
      });
      if (updated.count) return { amount: elite, multiplier: ELITE_PURCHASE_MULTIPLIER };
    }
    const updated = await tx.user.updateMany({
      where: {
        id: userId,
        points: { lte: MAX_POINTS - base },
        ...(purchase ? { subscriptionStatus: { not: ELITE_ACTIVE_STATUS } } : {}),
      },
      data: { points: { increment: base } },
    });
    if (updated.count) return { amount: base, multiplier: 1 };

    const user = await tx.user.findUnique({ where: { id: userId }, select: { points: true, subscriptionStatus: true } });
    if (!user) throw new BalanceLimitError();
    const wanted = purchase && user.subscriptionStatus === ELITE_ACTIVE_STATUS ? base * ELITE_PURCHASE_MULTIPLIER : base;
    if (user.points > MAX_POINTS - wanted) throw new BalanceLimitError();
  }
  throw new BalanceLimitError();
}

// Adds points atomically (safe under concurrent requests) and keeps the tier in sync.
// For purchases, the Elite multiplier is decided by the member's subscription status at
// the moment of crediting. Returns the points actually credited.
export async function awardPoints(userId: string, amount: number, description: string, options: AwardOptions = {}) {
  const { storeId, amountSpent, ticketReference, purchase = false } = options;
  // Reuse the ledger's unique primary key for a store-scoped receipt. No raw
  // reference in member history. Purchases without a reference still use cuid().
  const id = storeId && ticketReference
    ? "ticket_" + createHash("sha256").update(JSON.stringify([storeId, ticketReference])).digest("hex")
    : undefined;
  return prisma.$transaction(async (tx) => {
    const credited = await creditBalance(tx, userId, amount, purchase);
    // Duplicate receipts fail here on the primary key and roll back the credit above.
    await tx.pointsTransaction.create({
      data: {
        id, userId, amount: credited.amount, multiplier: credited.multiplier,
        type: "EARN", description, storeId, amountSpent,
      },
    });
    if (storeId && amountSpent !== undefined) {
      const store = await tx.store.findUniqueOrThrow({ where: { id: storeId }, select: { active: true } });
      if (!store.active) throw new InactiveStoreError();
    }
    const user = await tx.user.findUniqueOrThrow({ where: { id: userId }, select: { points: true, tier: true } });
    const tier = tierForPoints(user.points);
    if (tier !== user.tier) {
      await tx.user.update({ where: { id: userId }, data: { tier } });
    }
    return { points: user.points, tier, pointsEarned: credited.amount, multiplier: credited.multiplier };
  });
}
