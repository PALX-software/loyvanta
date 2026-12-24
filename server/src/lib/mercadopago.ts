import crypto from "crypto";
import { ELITE_TOTAL_MXN, isEliteTotalMxn } from "./elitePrice";

// Mercado Pago Subscriptions API (preapproval) over plain fetch. The access token and the
// webhook secret are read from the environment on each call and never logged.
export const MERCADOPAGO_API = "https://api.mercadopago.com";
// Total con IVA incluido ($199 + 16 % de IVA); ver lib/elitePrice.ts.
export const ELITE_MP_AMOUNT_MXN = ELITE_TOTAL_MXN;
export const ELITE_MP_CURRENCY = "MXN";
const REQUEST_TIMEOUT_MS = 10_000;
// Notifications older (or newer) than this are rejected as stale or replayed.
export const WEBHOOK_TOLERANCE_MS = 5 * 60 * 1000;

export function isMercadoPagoConfigured(env: NodeJS.ProcessEnv = process.env) {
  return Boolean(env.MERCADOPAGO_ACCESS_TOKEN);
}

// status is Mercado Pago's HTTP status when source is "response". Errors raised here
// before or instead of an answer (not configured, network or timeout, an id we refuse to
// send, an unexpected body) are "local" and carry status 0 or our own code; they never
// describe a decision taken by Mercado Pago.
export class MercadoPagoError extends Error {
  constructor(readonly status: number, message: string, readonly source: "response" | "local" = "local") {
    super(message);
    this.name = "MercadoPagoError";
  }
}

// Ids accepted for Mercado Pago's URL paths: digits, letters, dashes and underscores.
export const MP_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;
export function isSafeMercadoPagoId(id: string) {
  return MP_ID_PATTERN.test(id);
}

export const MERCADOPAGO_UNAVAILABLE_CODE = "MERCADOPAGO_UNAVAILABLE";
export const MERCADOPAGO_UNAVAILABLE_MESSAGE =
  "No pudimos comunicarnos con Mercado Pago para procesar tu suscripción. Intenta de nuevo en unos minutos.";
export const mercadoPagoUnavailableBody = () => ({ error: MERCADOPAGO_UNAVAILABLE_MESSAGE, code: MERCADOPAGO_UNAVAILABLE_CODE });

// Preapproval statuses: pending (not authorized yet), authorized, paused, cancelled.
export type MpPreapproval = {
  id: string;
  status: string;
  external_reference?: string | null;
  init_point?: string | null;
  next_payment_date?: string | null;
  auto_recurring?: { frequency?: number; frequency_type?: string; transaction_amount?: number; currency_id?: string } | null;
  summarized?: { charged_quantity?: number | null; last_charged_date?: string | null } | null;
};

export type MpAuthorizedPayment = {
  id: number | string;
  preapproval_id?: string | null;
  status?: string | null;
  payment?: { id?: number | string; status?: string | null } | null;
};

async function mpRequest<T>(method: string, path: string, body?: unknown, idempotencyKey?: string): Promise<T | null> {
  const token = process.env.MERCADOPAGO_ACCESS_TOKEN;
  if (!token) throw new MercadoPagoError(0, "Mercado Pago no está configurado");
  let res: Response;
  try {
    res = await fetch(`${MERCADOPAGO_API}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
        ...(idempotencyKey ? { "X-Idempotency-Key": idempotencyKey } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch {
    throw new MercadoPagoError(0, "Mercado Pago no respondió");
  }
  if (res.status === 404) return null;
  if (!res.ok) throw new MercadoPagoError(res.status, `Mercado Pago respondió ${res.status}`, "response");
  return (await res.json()) as T;
}

// Ids sent to Mercado Pago's URL path: digits, letters and dashes only. A refused id is a
// local error (nothing was sent), never mistaken for a 400 answered by Mercado Pago.
const safeId = (id: string) => {
  if (!isSafeMercadoPagoId(id)) throw new MercadoPagoError(0, "Identificador de Mercado Pago no válido", "local");
  return encodeURIComponent(id);
};

export function createElitePreapproval(input: { externalReference: string; payerEmail: string; backUrl: string }) {
  return createPreapproval({ ...input, reason: "Loyvanta Elite", months: 1, amountMxn: ELITE_MP_AMOUNT_MXN });
}

// A subscription without a card yet: the payer adds it at init_point. Mercado Pago rejects
// the payment if payer_email is not the e-mail of the Mercado Pago account that pays.
export async function createPreapproval(input: {
  reason: string;
  externalReference: string;
  payerEmail: string;
  backUrl: string;
  months: number;
  amountMxn: number;
}) {
  const created = await mpRequest<MpPreapproval>(
    "POST",
    "/preapproval",
    {
      reason: input.reason,
      external_reference: input.externalReference,
      payer_email: input.payerEmail,
      back_url: input.backUrl,
      status: "pending",
      auto_recurring: {
        frequency: input.months,
        frequency_type: "months",
        transaction_amount: input.amountMxn,
        currency_id: ELITE_MP_CURRENCY,
      },
    },
    // Our subscription id: a retried create returns the same preapproval.
    `elite-preapproval:${input.externalReference}`
  );
  if (!created?.id || !created.init_point) throw new MercadoPagoError(502, "Mercado Pago no devolvió la suscripción");
  return created;
}

export function getPreapproval(id: string) {
  return mpRequest<MpPreapproval>("GET", `/preapproval/${safeId(id)}`);
}

// Mercado Pago cancels a preapproval immediately (no "at period end" option): no further
// charges are attempted. Our end-of-period semantics live in our database.
export function cancelPreapproval(id: string) {
  return mpRequest<MpPreapproval>("PUT", `/preapproval/${safeId(id)}`, { status: "cancelled" });
}

// Full refund of one payment (POST /v1/payments/{id}/refunds). The idempotency key is the
// payment id, so a retried refund never refunds twice.
export function refundPayment(paymentId: string) {
  return mpRequest<{ id: number | string; status?: string }>(
    "POST",
    `/v1/payments/${safeId(paymentId)}/refunds`,
    {},
    `elite-refund:${paymentId}`
  );
}

export function getAuthorizedPayment(id: string) {
  return mpRequest<MpAuthorizedPayment>("GET", `/authorized_payments/${safeId(id)}`);
}

/** One payment as Mercado Pago has it now; null if unknown. A subscription's payment carries its reference. */
export function getPayment(id: string) {
  return mpRequest<{
    status?: string | null;
    external_reference?: string | null;
    transaction_amount?: number | null;
    date_approved?: string | null;
  }>("GET", `/v1/payments/${safeId(id)}`);
}

/** Payments disputed in a chargeback case; empty if Mercado Pago does not know it. */
export async function getChargebackPayments(id: string): Promise<string[]> {
  const found = await mpRequest<{ payments?: unknown[] | null }>("GET", `/v1/chargebacks/${safeId(id)}`);
  return (found?.payments ?? []).map(String).filter(isSafeMercadoPagoId);
}

type MpAuthorizedPaymentSearch = {
  results?: (MpAuthorizedPayment & {
    date_created?: string | null;
    debit_date?: string | null;
    transaction_amount?: number | null;
  })[] | null;
  paging?: { total?: number | null } | null;
};

export type MpCharge = { paymentId: string; status: string; amountMxn: number | null; date: Date | null };

// The search returns at most 15 charges per page and documents no order.
const CHARGES_PAGE = 15;
const CHARGES_MAX_PAGES = 20;

// Every charge of a preapproval that has a payment, whatever its state.
export async function listPreapprovalCharges(preapprovalId: string): Promise<MpCharge[]> {
  const charges = new Map<string, MpCharge>();
  for (let page = 0; page < CHARGES_MAX_PAGES; page += 1) {
    const offset = page * CHARGES_PAGE;
    const found = await mpRequest<MpAuthorizedPaymentSearch>(
      "GET",
      `/authorized_payments/search?preapproval_id=${safeId(preapprovalId)}&limit=${CHARGES_PAGE}&offset=${offset}`
    );
    const results = found?.results ?? [];
    for (const r of results) {
      const id = r?.payment?.id;
      const paymentId = typeof id === "number" && Number.isSafeInteger(id) ? String(id) : id;
      if (r?.preapproval_id !== preapprovalId || typeof paymentId !== "string" || !isSafeMercadoPagoId(paymentId)) continue;
      const time = Date.parse(r.debit_date ?? r.date_created ?? "");
      const amount = Number(r.transaction_amount);
      charges.set(paymentId, {
        paymentId,
        status: r.payment?.status ?? "",
        amountMxn: amount > 0 ? amount : null,
        date: Number.isNaN(time) ? null : new Date(time),
      });
    }
    // A short page is the last one, also when Mercado Pago omits the total.
    if (results.length < CHARGES_PAGE || offset + results.length >= (found?.paging?.total ?? Infinity)) return [...charges.values()];
  }
  throw new MercadoPagoError(0, "Demasiados cobros en una suscripción");
}

// The preapproval's charges (GET /authorized_payments/search), newest first: ids of the
// approved payments, and of those already refunded (Mercado Pago reports a refunded
// payment as "refunded", no longer "approved"). Only the first page of the search is read
// (no pagination): an Elite preapproval we closed has very few charges, and anything
// unexpected is left for manual review by the caller.
export async function listPreapprovalPayments(preapprovalId: string): Promise<{ approved: string[]; refunded: string[] }> {
  const found = await mpRequest<MpAuthorizedPaymentSearch>(
    "GET",
    `/authorized_payments/search?preapproval_id=${safeId(preapprovalId)}`
  );
  const when = (r: { date_created?: string | null; debit_date?: string | null }) => {
    const t = Date.parse(r.date_created ?? r.debit_date ?? "");
    return Number.isNaN(t) ? 0 : t;
  };
  const approved: string[] = [];
  const refunded: string[] = [];
  for (const r of (found?.results ?? [])
    .filter((r) => r?.preapproval_id === preapprovalId && r.payment?.id != null)
    .sort((a, b) => when(b) - when(a))) {
    const id = r.payment?.id;
    let safe: string | null = null;
    if (typeof id === "number" && Number.isSafeInteger(id)) safe = String(id);
    else if (typeof id === "string" && isSafeMercadoPagoId(id)) safe = id;
    if (!safe) continue;
    if (r.payment?.status === "approved") approved.push(safe);
    else if (r.payment?.status === "refunded") refunded.push(safe);
  }
  return { approved, refunded };
}

// Ids of the preapproval's approved (not refunded) payments, newest first.
export async function findApprovedPaymentIds(preapprovalId: string): Promise<string[]> {
  return (await listPreapprovalPayments(preapprovalId)).approved;
}

// A refund Mercado Pago itself refused for good: an HTTP 4xx answer other than auth (401,
// 403), timeout (408), conflict (409, e.g. a refund already in progress) or rate limit
// (429), such as a payment that can no longer be refunded. Local errors (network, timeout,
// an id we did not send) are never permanent: the notification is retried.
export function isPermanentRefundError(err: unknown) {
  return err instanceof MercadoPagoError
    && err.source === "response"
    && err.status >= 400 && err.status < 500
    && ![401, 403, 408, 409, 429].includes(err.status);
}

// Only a preapproval with exactly the Elite terms can grant Elite.
export function hasEliteTerms(p: MpPreapproval) {
  const r = p.auto_recurring;
  return Boolean(
    r && r.frequency === 1 && r.frequency_type === "months"
      && isEliteTotalMxn(r.transaction_amount) && r.currency_id === ELITE_MP_CURRENCY
  );
}

export type SignatureCheck = { ok: true } | { ok: false; reason: "missing" | "malformed" | "stale" | "mismatch" };

// Verifies Mercado Pago's x-signature header ("ts=<ts>,v1=<hex>"): HMAC-SHA256 with the
// webhook secret over "id:<data.id>;request-id:<x-request-id>;ts:<ts>;", compared in
// constant time; notifications outside ±5 minutes are rejected.
export function verifyMercadoPagoSignature(input: {
  signature: string | undefined;
  requestId: string | undefined;
  dataId: string | undefined;
  secret: string;
  now?: number;
}): SignatureCheck {
  const { signature, requestId, dataId, secret } = input;
  if (!signature || !requestId || !dataId) return { ok: false, reason: "missing" };
  const parts = new Map<string, string>();
  for (const part of signature.split(",")) {
    const [key, ...rest] = part.split("=");
    if (key && rest.length) parts.set(key.trim(), rest.join("=").trim());
  }
  const ts = parts.get("ts");
  const v1 = parts.get("v1");
  if (!ts || !v1 || !/^\d{1,16}$/.test(ts) || !/^[0-9a-f]{64}$/i.test(v1)) return { ok: false, reason: "malformed" };
  // Mercado Pago documents the timestamp in seconds; accept milliseconds too.
  const tsMs = ts.length > 11 ? Number(ts) : Number(ts) * 1000;
  if (Math.abs((input.now ?? Date.now()) - tsMs) > WEBHOOK_TOLERANCE_MS) return { ok: false, reason: "stale" };
  // Alphanumeric ids are signed in lower case.
  const id = /^[a-z0-9]+$/i.test(dataId) ? dataId.toLowerCase() : dataId;
  const manifest = `id:${id};request-id:${requestId};ts:${ts};`;
  const expected = crypto.createHmac("sha256", secret).update(manifest).digest();
  const received = Buffer.from(v1, "hex");
  if (received.length !== expected.length || !crypto.timingSafeEqual(received, expected)) {
    return { ok: false, reason: "mismatch" };
  }
  return { ok: true };
}
