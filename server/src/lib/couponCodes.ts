import { randomInt } from "crypto";
import { Prisma } from "@prisma/client";
import { prisma } from "./prisma";
import { TenantClient } from "./tenant";

// A coupon is used when the retailer reads the member's one-time code, not when the member says
// so: a screen that reads "used" proves nothing at the till.

export const CODE_TTL_MS = 10 * 60_000;
/** A code about to expire is replaced instead of shown again. */
const MIN_LEFT_MS = 2 * 60_000;
// Without 0/O, 1/I/L: the cashier may type it.
const ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";
const CODE_LENGTH = 6;
const newCode = () => Array.from({ length: CODE_LENGTH }, () => ALPHABET[randomInt(ALPHABET.length)]).join("");

/** What the cashier typed or scanned, without spaces, dashes or lower case. */
export const normalizeCode = (value: string) => value.toUpperCase().replace(/[^A-Z0-9]/g, "");

type Refusal = { status: number; body: { error: string; code: string } };
const refuse = (status: number, code: string, error: string): Refusal => ({ status, body: { error, code } });

const isUnique = (err: unknown) => err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002";

/** The current code of a coupon already checked to be usable, or a new one; null if it was just used. */
export async function couponCode(plazaId: string, userCouponId: string, couponExpiresAt: Date) {
  for (let attempt = 0; ; attempt += 1) {
    const now = new Date();
    const current = await prisma.couponCode.findUnique({ where: { userCouponId } });
    if (current?.usedAt) return null;
    // The code never outlives the coupon.
    const expiresAt = new Date(Math.min(now.getTime() + CODE_TTL_MS, couponExpiresAt.getTime()));
    // Two open screens show the same code.
    if (current && (current.expiresAt.getTime() - now.getTime() > MIN_LEFT_MS || current.expiresAt >= expiresAt)) return current;
    const data = { code: newCode(), expiresAt };
    try {
      if (!current) return await prisma.couponCode.create({ data: { ...data, plazaId, userCouponId } });
      const { count } = await prisma.couponCode.updateMany({ where: { userCouponId, code: current.code, usedAt: null }, data });
      if (count) return { ...current, ...data };
    } catch (err) {
      // That code is taken in the plaza, or another request created this row.
      if (!isUnique(err) || attempt >= 4) throw err;
    }
    if (attempt >= 4) throw new Error("No se pudo generar el código del cupón");
  }
}

const when = (date: Date) =>
  date.toLocaleString("es-MX", { day: "numeric", month: "long", hour: "2-digit", minute: "2-digit", timeZone: "America/Mexico_City" });

type Store = { id: string; plazaId: string };
type CodeResult = {
  refusal?: Refusal;
  coupon?: { title: string; description: string; value: string; store: string | null; expiresAt: Date };
  usedAt?: Date;
};

/** The coupon behind a code if this store can use it now, or why not. `db` is scoped to the plaza. */
export async function readCouponCode(db: TenantClient, store: Store, code: string, now = new Date()): Promise<CodeResult> {
  const row = await db.couponCode.findFirst({
    where: { code },
    include: { userCoupon: { include: { coupon: { include: { store: { select: { name: true } } } } } } },
  });
  const notFound = refuse(404, "CODE_NOT_FOUND", "No encontramos ese código. Pide al socio que lo muestre de nuevo.");
  if (!row) return { refusal: notFound };
  const { userCoupon } = row;
  const { coupon } = userCoupon;
  if (coupon.storeId && coupon.storeId !== store.id) {
    return { refusal: refuse(409, "WRONG_STORE", `Este cupón solo se usa en ${coupon.store?.name ?? "otro local"}.`) };
  }
  if (row.usedAt) {
    return { refusal: refuse(409, "COUPON_USED", `Este cupón ya se usó el ${when(row.usedAt)} en ${row.storeId === store.id ? "tu local" : "otro local"}.`) };
  }
  // Another request used it between the two reads of this query.
  if (userCoupon.status === "REDEEMED") return { refusal: refuse(409, "COUPON_USED", "Este cupón ya se usó.") };
  if (userCoupon.status !== "ACTIVE") return { refusal: notFound };
  if (coupon.expiresAt <= now) return { refusal: refuse(409, "COUPON_EXPIRED", "Este cupón ya venció.") };
  if (row.expiresAt <= now) return { refusal: refuse(409, "CODE_EXPIRED", "El código venció. Pide al socio que muestre uno nuevo.") };
  return {
    coupon: {
      title: coupon.title,
      description: coupon.description,
      value: coupon.value,
      store: coupon.store?.name ?? null,
      expiresAt: coupon.expiresAt,
    },
  };
}

/** Uses the coupon behind the code. Only one of several simultaneous requests succeeds. */
export async function useCouponCode(db: TenantClient, store: Store, code: string): Promise<CodeResult> {
  const read = await readCouponCode(db, store, code);
  if (read.refusal) return read;
  const usedAt = new Date();
  const used = await prisma.$transaction(async (tx) => {
    // The coupon first, in the same order as closing the account.
    const { count } = await tx.userCoupon.updateMany({
      where: {
        plazaId: store.plazaId, status: "ACTIVE", coupon: { expiresAt: { gt: usedAt } },
        useCode: { code, usedAt: null, expiresAt: { gt: usedAt } },
      },
      data: { status: "REDEEMED", redeemedAt: usedAt },
    });
    if (!count) return false;
    const marked = await tx.couponCode.updateMany({ where: { plazaId: store.plazaId, code, usedAt: null }, data: { usedAt, storeId: store.id } });
    // The member asked for a new code in between: undo, that code no longer exists.
    if (!marked.count) throw new CodeReplacedError();
    return true;
  }).catch((err) => {
    if (err instanceof CodeReplacedError) return false;
    throw err;
  });
  if (used) return { coupon: read.coupon, usedAt };
  const again = await readCouponCode(db, store, code);
  return again.refusal ? again : { refusal: refuse(409, "TRY_AGAIN", "El cupón cambió mientras lo validabas. Revisa el código otra vez.") };
}

class CodeReplacedError extends Error {}
