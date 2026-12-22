import { createHash } from "node:crypto";
import { Prisma } from "@prisma/client";
import { prisma } from "./prisma";
import { tierForPoints } from "./tiers";

interface AwardOptions {
  storeId?: string;
  // Purchase amount and optional unique receipt number from the retailer.
  amountSpent?: number;
  ticketReference?: string;
  // Client-generated key for one submit attempt, used when there is no receipt number.
  idempotencyKey?: string;
}

export const MAX_POINTS = 2_147_483_647; // Prisma Int / PostgreSQL integer
export class BalanceLimitError extends Error {}
export class InactiveStoreError extends Error {}

// Reuse the ledger's unique primary key for a store-scoped receipt number or, without
// one, for the client's idempotency key, so a retried submission cannot credit twice.
// No raw reference in member history. Other purchases still use cuid().
export function awardLedgerId({ storeId, ticketReference, idempotencyKey }: AwardOptions) {
  if (!storeId) return undefined;
  if (ticketReference) return "ticket_" + sha256([storeId, ticketReference]);
  if (idempotencyKey) return "idem_" + sha256([storeId, idempotencyKey]);
  return undefined;
}

function sha256(value: unknown) {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

// Adds points atomically (safe under concurrent requests) and keeps the tier in sync.
export async function awardPoints(userId: string, amount: number, description: string, options: AwardOptions = {}) {
  const id = awardLedgerId(options);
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
