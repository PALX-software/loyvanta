import { createHash } from "node:crypto";
import { Prisma } from "@prisma/client";
import { prisma } from "./prisma";
import { tierForPoints } from "./tiers";

interface AwardOptions {
  storeId?: string;
  // Purchase amount and optional unique receipt number from the retailer.
  amountSpent?: number;
  ticketReference?: string;
}

export const MAX_POINTS = 2_147_483_647; // Prisma Int / PostgreSQL integer
export class BalanceLimitError extends Error {}
export class InactiveStoreError extends Error {}

// Adds points atomically (safe under concurrent requests) and keeps the tier in sync.
export async function awardPoints(userId: string, amount: number, description: string, options: AwardOptions = {}) {
  const { storeId, amountSpent, ticketReference } = options;
  // Reuse the ledger's unique primary key for a store-scoped receipt. No raw
  // reference in member history. Purchases without a reference still use cuid().
  const id = storeId && ticketReference
    ? "ticket_" + createHash("sha256").update(JSON.stringify([storeId, ticketReference])).digest("hex")
    : undefined;
  return prisma.$transaction((tx) => awardPointsInTx(tx, userId, amount, description, options, id));
}

// Same as awardPoints, but runs inside a transaction the caller already holds.
export async function awardPointsInTx(
  tx: Prisma.TransactionClient,
  userId: string,
  amount: number,
  description: string,
  options: AwardOptions = {},
  id?: string
) {
  const { storeId, amountSpent } = options;
  await tx.pointsTransaction.create({
    data: { id, userId, amount, type: "EARN", description, storeId, amountSpent },
  });
  const updated = await tx.user.updateMany({
    where: { id: userId, points: { lte: MAX_POINTS - amount } },
    data: { points: { increment: amount } },
  });
  if (!updated.count) throw new BalanceLimitError();
  if (storeId && amountSpent !== undefined) {
    const store = await tx.store.findUniqueOrThrow({ where: { id: storeId }, select: { active: true } });
    if (!store.active) throw new InactiveStoreError();
  }
  const user = await tx.user.findUniqueOrThrow({ where: { id: userId }, select: { points: true, tier: true } });
  const tier = tierForPoints(user.points);
  if (tier !== user.tier) {
    await tx.user.update({ where: { id: userId }, data: { tier } });
  }
  return { points: user.points, tier };
}
