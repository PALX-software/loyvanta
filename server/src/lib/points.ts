import { createHash } from "node:crypto";
import { eliteWhere, isEliteNow, notEliteWhere } from "./elite";
import { Prisma } from "@prisma/client";
import { assertWithinDailyLimits, lockMemberPurchases, recordPurchaseAlerts } from "./fraud";
import { usedNow } from "./memberActivity";
import { ClosedAccountError, lockOpenAccount } from "./memberAccount";
import { prisma } from "./prisma";
import { tierForPoints } from "./tiers";

interface AwardOptions {
  storeId?: string;
  // Purchase amount and optional unique receipt number from the retailer.
  amountSpent?: number;
  ticketReference?: string;
  // Client-generated key for one submit attempt, used when there is no receipt number.
  idempotencyKey?: string;
  // Purchases earn the Loyvanta Elite multiplier; check-ins and other credits do not.
  purchase?: boolean;
}

export const MAX_POINTS = 2_147_483_647; // Prisma Int / PostgreSQL integer
export const ELITE_PURCHASE_MULTIPLIER = 2;
export const ELITE_ACTIVE_STATUS = "ACTIVE";
export class BalanceLimitError extends Error {}
export class InactiveStoreError extends Error {}

type Tx = Prisma.TransactionClient;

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

// Credits the user's balance in a single conditional UPDATE per multiplier, so the
// Elite decision and the increment use the same row version (no read-then-write).
async function creditBalance(tx: Tx, plazaId: string, userId: string, base: number, purchase: boolean) {
  // A concurrent subscription change between the two statements can make both miss
  // without the balance being at its limit; re-evaluate a few times before giving up.
  const now = new Date();
  for (let attempt = 0; attempt < 3; attempt++) {
    // A doubled amount beyond INT4 cannot be stored; the re-read below answers BalanceLimitError.
    if (purchase && base * ELITE_PURCHASE_MULTIPLIER <= MAX_POINTS) {
      const elite = base * ELITE_PURCHASE_MULTIPLIER;
      const updated = await tx.user.updateMany({
        where: { id: userId, plazaId, ...eliteWhere(now), points: { lte: MAX_POINTS - elite } },
        data: { points: { increment: elite }, ...usedNow(now) },
      });
      if (updated.count) return { amount: elite, multiplier: ELITE_PURCHASE_MULTIPLIER };
    }
    const updated = await tx.user.updateMany({
      where: {
        id: userId,
        plazaId,
        points: { lte: MAX_POINTS - base },
        ...(purchase ? notEliteWhere(now) : {}),
      },
      data: { points: { increment: base }, ...usedNow(now) },
    });
    if (updated.count) return { amount: base, multiplier: 1 };

    const user = await tx.user.findUnique({
      where: { id: userId, plazaId },
      select: { points: true, subscriptionStatus: true, subscriptionCancelAtPeriodEnd: true, subscriptionRenewsAt: true },
    });
    if (!user) throw new BalanceLimitError();
    const wanted = purchase && isEliteNow(user, now) ? base * ELITE_PURCHASE_MULTIPLIER : base;
    if (user.points > MAX_POINTS - wanted) throw new BalanceLimitError();
  }
  throw new BalanceLimitError();
}

// Adds points atomically (safe under concurrent requests) and keeps the tier in sync.
// For purchases, the Elite multiplier is decided by the member's subscription status at
// the moment of crediting. Returns the points actually credited.
// plazaId is the caller's verified plaza: the member and the store must belong to it (the
// ledger row's composite foreign keys reject anything else).
export async function awardPoints(plazaId: string, userId: string, amount: number, description: string, options: AwardOptions = {}) {
  const id = awardLedgerId(options);
  // Store purchases of one member are serialized by an advisory lock (daily limits), so
  // concurrent awards may wait for each other: allow more than the 5 s default.
  return prisma.$transaction((tx) => awardPointsInTx(tx, plazaId, userId, amount, description, options, id), {
    maxWait: 10_000,
    timeout: 20_000,
  });
}

// Same as awardPoints, but runs inside a transaction the caller already holds.
export async function awardPointsInTx(
  tx: Tx,
  plazaId: string,
  userId: string,
  amount: number,
  description: string,
  options: AwardOptions = {},
  id?: string
) {
  const { storeId, amountSpent, purchase = false } = options;
  // A purchase registered by a store counts towards the member's daily limits.
  const storePurchase = purchase && storeId !== undefined && amountSpent !== undefined;
  let checkLimits = storePurchase;
  if (storePurchase) {
    await lockMemberPurchases(tx, userId);
    // A retry of a receipt / idempotency key that already landed must reach the duplicate-key
    // error below (replay or "Ticket ya registrado"), never a limit error, and never count twice.
    if (id && (await tx.pointsTransaction.findUnique({ where: { id }, select: { id: true } }))) checkLimits = false;
  }
  // The member may have closed the account since the caller read it: nothing is credited to it.
  if (!(await lockOpenAccount(tx, userId))) throw new ClosedAccountError();
  // Taken after the lock: the day and window are those of the moment the purchase lands.
  const now = new Date();
  const credited = await creditBalance(tx, plazaId, userId, amount, purchase);
  // Limits are measured in MXN spent, independent of the Elite multiplier and the store rate.
  if (checkLimits) await assertWithinDailyLimits(tx, userId, storeId as string, amountSpent as number, now);
  // Duplicate receipts / idempotency keys fail here on the primary key and roll back the credit above.
  await tx.pointsTransaction.create({
    data: {
      id, plazaId, userId, amount: credited.amount, multiplier: credited.multiplier,
      type: "EARN", description, storeId, amountSpent,
      ...(storePurchase ? { createdAt: now } : {}),
    },
  });
  if (storeId && amountSpent !== undefined) {
    const store = await tx.store.findUniqueOrThrow({ where: { id: storeId, plazaId }, select: { active: true } });
    if (!store.active) throw new InactiveStoreError();
  }
  if (storePurchase) {
    await recordPurchaseAlerts(tx, { plazaId, userId, storeId: storeId as string, amountSpent: amountSpent as number, credited: credited.amount, now });
  }
  const user = await tx.user.findUniqueOrThrow({ where: { id: userId, plazaId }, select: { points: true, tier: true } });
  const tier = tierForPoints(user.points);
  if (tier !== user.tier) {
    await tx.user.update({ where: { id: userId, plazaId }, data: { tier } });
  }
  return { points: user.points, tier, pointsEarned: credited.amount, multiplier: credited.multiplier };
}
