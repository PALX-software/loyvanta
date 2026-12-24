import { Prisma } from "@prisma/client";
import { prisma } from "./prisma";

type Tx = Prisma.TransactionClient;

// Business day for the daily limits: the plaza operates in Mexico City time.
export const PLAZA_TIME_ZONE = "America/Mexico_City";

export const FRAUD_ALERT_KINDS = [
  "STORE_DAILY_MXN", // member reached the MXN spent limit at one store for the day
  "PLAZA_DAILY_MXN", // member reached the plaza-wide MXN spent limit for the day
  "STORE_DAILY_PURCHASES", // member reached the purchase-count limit at one store for the day
  "BURST", // one store credited the same member many times in a short window
  "LARGE_TICKET", // single ticket above the review threshold
  "MEMBER_DAILY_TOTAL", // one store credited one member a high total in the day, below the limits
  "STORE_DAILY_TOTAL", // one store credited a high total in the day, adding up all its members
] as const;
export type FraudAlertKind = (typeof FRAUD_ALERT_KINDS)[number];
export type DailyLimitKind = Extract<FraudAlertKind, "STORE_DAILY_MXN" | "PLAZA_DAILY_MXN" | "STORE_DAILY_PURCHASES">;

function envInt(name: string, fallback: number) {
  const raw = process.env[name];
  if (raw === undefined || raw.trim() === "") return fallback;
  const value = Number(raw);
  return Number.isSafeInteger(value) && value > 0 ? value : fallback;
}

// Read on every request so operations can tune them with an env change and a restart,
// and tests can set them per case. The daily caps are measured in MXN spent (the sum of
// the tickets' amountSpent), so they do not depend on the Elite 2x or the store's rate.
// The defaults never reject a single ticket the cashier can register (MAX_AMOUNT_SPENT
// in routes/retailer.ts is 100,000 MXN).
export function purchaseLimits() {
  return {
    storeDailyMxn: envInt("PURCHASE_MXN_DAILY_LIMIT_PER_STORE", 150_000),
    plazaDailyMxn: envInt("PURCHASE_MXN_DAILY_LIMIT_PER_MEMBER", 300_000),
    storeDailyPurchases: envInt("PURCHASES_DAILY_LIMIT_PER_STORE", 10),
    burstCount: envInt("FRAUD_ALERT_BURST_COUNT", 3),
    burstWindowMinutes: envInt("FRAUD_ALERT_BURST_WINDOW_MINUTES", 10),
    largeTicketMxn: envInt("FRAUD_ALERT_LARGE_TICKET_MXN", 20_000),
    memberTotalMxn: envInt("FRAUD_ALERT_MEMBER_DAILY_MXN", 60_000),
    storeTotalMxn: envInt("FRAUD_ALERT_STORE_DAILY_MXN", 300_000),
  };
}

export class DailyLimitError extends Error {
  constructor(
    readonly kind: DailyLimitKind,
    readonly detail: Record<string, number>
  ) {
    super(kind);
  }
}

// Spanish message shown to the cashier for every daily limit. It is deliberately the same
// for all of them, so a store cannot learn what the member spent elsewhere in the plaza.
export const DAILY_LIMIT_MESSAGE =
  "Este socio alcanzó el límite diario de compras con puntos. Si es un error, contacta a la administración de la plaza.";

// Amounts have at most two decimals: compare in cents so float sums cannot drift.
const cents = (mxn: number) => Math.round(mxn * 100);

const partsFormatter = new Intl.DateTimeFormat("en-US", {
  timeZone: PLAZA_TIME_ZONE,
  hourCycle: "h23",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
});

// Offset (ms) of Mexico City from UTC at the given instant.
function zoneOffsetMs(at: Date) {
  const parts = Object.fromEntries(partsFormatter.formatToParts(at).map((p) => [p.type, p.value]));
  const asUtc = Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour, +parts.minute, +parts.second);
  return asUtc - Math.floor(at.getTime() / 1000) * 1000;
}

// Start (as a UTC instant) of the Mexico City calendar day that contains `at`.
// Handles any offset the zone database defines (Mexico City has no DST since 2022).
export function plazaDayStart(at: Date = new Date()) {
  const local = new Date(at.getTime() + zoneOffsetMs(at));
  const midnightAsUtc = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate());
  // The offset at midnight may differ from the one at `at` if a transition happened that day.
  const guess = new Date(midnightAsUtc - zoneOffsetMs(new Date(midnightAsUtc)));
  return new Date(midnightAsUtc - zoneOffsetMs(guess));
}

/** Day of week (0 = Sunday … 6 = Saturday) and hour (0–23) of `at` in Mexico City. */
export function plazaWeekdayAndHour(at: Date) {
  const local = new Date(at.getTime() + zoneOffsetMs(at));
  return { weekday: local.getUTCDay(), hour: local.getUTCHours() };
}

// A member account belongs to one plaza, so the member's "plaza-wide" daily limit is per plaza.
// Serializes purchase credits for one member across all stores until the transaction ends,
// so the daily totals read below cannot be raced by a concurrent request.
export async function lockMemberPurchases(tx: Tx, userId: string) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${"loyvanta:purchase:" + userId}, 0))`;
}

// Purchases are the EARN rows a store registered with a ticket amount (check-ins have no amountSpent).
const purchaseWhere = (userId: string, since: Date) => ({
  userId,
  type: "EARN",
  amountSpent: { not: null },
  storeId: { not: null },
  createdAt: { gte: since },
});

// Must run inside the transaction holding lockMemberPurchases, before the new ledger row is written.
// Throws DailyLimitError (nothing is credited) when the new purchase would exceed a daily limit.
// `amountSpent` is the ticket amount in MXN, not the points credited.
export async function assertWithinDailyLimits(tx: Tx, userId: string, storeId: string, amountSpent: number, now: Date) {
  const limits = purchaseLimits();
  const since = plazaDayStart(now);
  const [plaza, store] = await Promise.all([
    tx.pointsTransaction.aggregate({ where: purchaseWhere(userId, since), _sum: { amountSpent: true } }),
    tx.pointsTransaction.aggregate({ where: { ...purchaseWhere(userId, since), storeId }, _sum: { amountSpent: true }, _count: true }),
  ]);
  const storeSpent = cents(store._sum.amountSpent ?? 0);
  const plazaSpent = cents(plaza._sum.amountSpent ?? 0);
  const attempted = cents(amountSpent);
  if (store._count + 1 > limits.storeDailyPurchases) {
    throw new DailyLimitError("STORE_DAILY_PURCHASES", { limit: limits.storeDailyPurchases, purchasesToday: store._count });
  }
  if (storeSpent + attempted > limits.storeDailyMxn * 100) {
    throw new DailyLimitError("STORE_DAILY_MXN", { limitMxn: limits.storeDailyMxn, spentTodayMxn: storeSpent / 100, attemptedMxn: amountSpent });
  }
  if (plazaSpent + attempted > limits.plazaDailyMxn * 100) {
    throw new DailyLimitError("PLAZA_DAILY_MXN", { limitMxn: limits.plazaDailyMxn, spentTodayMxn: plazaSpent / 100, attemptedMxn: amountSpent });
  }
}

// Review alerts for a purchase that was credited. Runs in the same transaction, after the
// ledger row exists, so the burst count includes the current purchase.
export async function recordPurchaseAlerts(
  tx: Tx,
  { plazaId, userId, storeId, amountSpent, credited, now }: { plazaId: string; userId: string; storeId: string; amountSpent: number; credited: number; now: Date }
) {
  const limits = purchaseLimits();
  if (amountSpent > limits.largeTicketMxn) {
    await tx.fraudAlert.create({
      data: { plazaId, userId, storeId, kind: "LARGE_TICKET", detail: { amountSpent, pointsCredited: credited, thresholdMxn: limits.largeTicketMxn } },
    });
  }
  await alertDailyTotals(tx, { plazaId, userId, storeId, now }, limits);
  const windowStart = new Date(now.getTime() - limits.burstWindowMinutes * 60_000);
  const recent = await tx.pointsTransaction.count({ where: { ...purchaseWhere(userId, windowStart), storeId } });
  if (recent > limits.burstCount) {
    // One open burst alert per member, store and day is enough for the reviewer.
    const existing = await tx.fraudAlert.findFirst({
      where: { userId, storeId, kind: "BURST", createdAt: { gte: plazaDayStart(now) } },
      select: { id: true },
    });
    if (!existing) {
      await tx.fraudAlert.create({
        data: { plazaId, userId, storeId, kind: "BURST", detail: { purchases: recent, windowMinutes: limits.burstWindowMinutes, threshold: limits.burstCount } },
      });
    }
  }
}

// Many purchases just under the other thresholds (same member, or several accounts) still show
// up in the day's totals. One alert per day for each total.
async function alertDailyTotals(
  tx: Tx,
  { plazaId, userId, storeId, now }: { plazaId: string; userId: string; storeId: string; now: Date },
  limits: ReturnType<typeof purchaseLimits>
) {
  const since = plazaDayStart(now);
  const { userId: _member, ...anyMember } = purchaseWhere(userId, since);
  const total = async (where: Prisma.PointsTransactionWhereInput) => {
    const { _sum, _count } = await tx.pointsTransaction.aggregate({ where, _sum: { amountSpent: true }, _count: true });
    return { spentTodayMxn: cents(_sum.amountSpent ?? 0) / 100, purchasesToday: _count };
  };
  const raise = async (kind: FraudAlertKind, thresholdMxn: number, totals: { spentTodayMxn: number; purchasesToday: number }, same: Prisma.FraudAlertWhereInput) => {
    if (totals.spentTodayMxn <= thresholdMxn) return;
    const exists = await tx.fraudAlert.count({ where: { plazaId, storeId, kind, createdAt: { gte: since }, ...same } });
    if (!exists) await tx.fraudAlert.create({ data: { plazaId, userId, storeId, kind, detail: { ...totals, thresholdMxn } } });
  };
  await raise("MEMBER_DAILY_TOTAL", limits.memberTotalMxn, await total({ ...purchaseWhere(userId, since), storeId }), { userId });
  await raise("STORE_DAILY_TOTAL", limits.storeTotalMxn, await total({ ...anyMember, plazaId, storeId }), {});
}

// Records that a store hit a daily limit for a member. Written outside the rolled-back
// purchase transaction; repeated attempts the same day add no new alert.
export async function recordLimitAlert(plazaId: string, userId: string, storeId: string, error: DailyLimitError, now = new Date()) {
  await prisma.$transaction(async (tx) => {
    await lockMemberPurchases(tx, userId);
    const existing = await tx.fraudAlert.findFirst({
      where: { userId, storeId, kind: error.kind, createdAt: { gte: plazaDayStart(now) } },
      select: { id: true },
    });
    if (!existing) {
      await tx.fraudAlert.create({ data: { plazaId, userId, storeId, kind: error.kind, detail: error.detail } });
    }
  });
}
