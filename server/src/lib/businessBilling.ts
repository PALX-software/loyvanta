import { BusinessSubscription, Prisma } from "@prisma/client";
import { BillingPeriod, BusinessPlanId, PERIOD_MONTHS, PLAN_NAMES, planTotalCents } from "./businessPlans";
import { recordBusinessPayments } from "./businessInvoicing";
import { CHECKOUT_URL_INVALID_BODY, isAllowedCheckoutUrl } from "./checkoutUrl";
import {
  cancelPreapproval,
  createPreapproval,
  getPreapproval,
  isMercadoPagoConfigured,
  isPermanentRefundError,
  listPreapprovalPayments,
  mercadoPagoUnavailableBody,
  MpPreapproval,
  refundPayment,
} from "./mercadopago";
import { publishedTerms } from "./businessTerms";
import { prisma } from "./prisma";
import { isUniqueViolation, PAYMENT_GRACE_MS, PENDING_CHECKOUT_TTL_MS } from "./subscriptions";

// Suscripciones de Loyvanta Elite de los locatarios y las plazas (docs/adr-cobro-elite-negocios.md).
// Mercado Pago decide si hay un cobro: aquí solo se guarda lo que responde su API, nunca lo que
// diga una notificación o el navegador.

/**
 * Los cobros nuevos están apagados salvo que el entorno lo pida de forma expresa y tenga las
 * credenciales de Mercado Pago y las condiciones publicadas. Consultar, cancelar y atender notificaciones de lo ya contratado
 * no depende de este interruptor.
 */
export function isBusinessBillingOpen(env: NodeJS.ProcessEnv = process.env) {
  return env.BUSINESS_BILLING === "on" && isMercadoPagoConfigured(env) && Boolean(env.MERCADOPAGO_WEBHOOK_SECRET)
    && publishedTerms(env) !== null;
}

export const BUSINESS_BILLING_CLOSED_BODY = {
  error: "La contratación en línea todavía no está disponible.",
  code: "BUSINESS_BILLING_CLOSED",
};

/** Quien paga: un local (con storeId) o la plaza (storeId null). */
export type Owner = { plazaId: string; storeId: string | null };
type Result = { status: number; body: Record<string, unknown> };
type Status = "PENDING" | "ACTIVE" | "PAST_DUE" | "CANCELED";

const OPEN: Status[] = ["PENDING", "ACTIVE", "PAST_DUE"];
// Se lee Mercado Pago sin bloquear la fila; si cambió mientras tanto, se vuelve a leer.
const SYNC_ATTEMPTS = 3;
// Una fila sin enlace de pago es una contratación que otra petición está creando ahora mismo.
const CREATING_MS = 60_000;
// Renovaciones que se detienen a la vez al suspender una plaza.
const STOP_BATCH = 10;

export const openBusinessSubscription = (owner: Owner) =>
  prisma.businessSubscription.findFirst({ where: { ...owner, status: { in: OPEN } } });

export const latestBusinessSubscription = (owner: Owner) =>
  prisma.businessSubscription.findFirst({ where: owner, orderBy: { createdAt: "desc" } });

/** El mismo día `months` meses después, o el último de ese mes (31 ene → 28 o 29 feb). */
export function addMonths(date: Date, months: number) {
  const next = new Date(date);
  const day = next.getUTCDate();
  next.setUTCDate(1);
  next.setUTCMonth(next.getUTCMonth() + months);
  const lastDay = new Date(Date.UTC(next.getUTCFullYear(), next.getUTCMonth() + 1, 0)).getUTCDate();
  next.setUTCDate(Math.min(day, lastDay));
  return next;
}

const parseDate = (value: string | null | undefined) => {
  const time = Date.parse(value ?? "");
  return Number.isNaN(time) ? null : new Date(time);
};

/**
 * Fin del periodo pagado: el próximo cobro que informa Mercado Pago, sin pasar de un periodo
 * después del último cobro aprobado. Nunca se acorta un periodo ya reconocido.
 */
function periodEnd(row: BusinessSubscription, p: MpPreapproval, now: Date) {
  const months = PERIOD_MONTHS[row.period as BillingPeriod];
  const next = parseDate(p.next_payment_date);
  const last = parseDate(p.summarized?.last_charged_date);
  const cap = last ? addMonths(last, months) : null;
  const end = next && cap ? (next < cap ? next : cap) : next ?? cap ?? row.currentPeriodEnd ?? addMonths(now, months);
  return row.currentPeriodEnd && row.currentPeriodEnd > end ? row.currentPeriodEnd : end;
}

function hasTerms(row: BusinessSubscription, p: MpPreapproval) {
  const r = p.auto_recurring;
  return Boolean(
    r
      && r.frequency === PERIOD_MONTHS[row.period as BillingPeriod]
      && r.frequency_type === "months"
      && Math.round(Number(r.transaction_amount) * 100) === row.amountCents
      && r.currency_id === "MXN"
  );
}

const canStillCharge = (p: MpPreapproval) => p.status !== "cancelled";
const isLive = (row: BusinessSubscription, now: Date) =>
  row.status === "ACTIVE" && Boolean(row.currentPeriodEnd && row.currentPeriodEnd > now);

type State = { status: Status; currentPeriodEnd: Date | null; cancelAtPeriodEnd: boolean };
type Next = State & {
  /** La suscripción terminó aquí: Mercado Pago no debe volver a cobrarla. */
  stop: boolean;
};

/** Estado que corresponde a lo que Mercado Pago informa ahora. */
export function nextBusinessState(row: BusinessSubscription, p: MpPreapproval | null, charged: boolean, now = new Date()): Next {
  const same: State = { status: row.status as Status, currentPeriodEnd: row.currentPeriodEnd, cancelAtPeriodEnd: row.cancelAtPeriodEnd };
  // Lo pagado se conserva hasta su fecha; después, o si nunca se pagó, queda cancelada.
  const ended: State = isLive(row, now)
    ? { ...same, cancelAtPeriodEnd: true }
    : { ...same, status: "CANCELED", cancelAtPeriodEnd: false };

  if (!p) return { ...ended, stop: false };
  const closed = row.status === "CANCELED" || row.cancelAtPeriodEnd;
  if (closed || !hasTerms(row, p) || p.status === "paused" || p.status === "cancelled") return { ...ended, stop: canStillCharge(p) };
  // Sin un primer cobro aprobado no hay suscripción activa.
  if (p.status !== "authorized" || !charged) return { ...same, stop: false };

  const end = periodEnd(row, p, now);
  // Unos días de gracia para que Mercado Pago cobre la renovación y sus reintentos.
  const active = end.getTime() + PAYMENT_GRACE_MS > now.getTime();
  return { status: active ? "ACTIVE" : "PAST_DUE", currentPeriodEnd: end, cancelAtPeriodEnd: false, stop: false };
}

async function lockRow(tx: Prisma.TransactionClient, id: string) {
  await tx.$queryRaw`SELECT id FROM "BusinessSubscription" WHERE id = ${id} FOR UPDATE`;
  return tx.businessSubscription.findUniqueOrThrow({ where: { id } });
}

const sameRow = (a: BusinessSubscription, b: BusinessSubscription) =>
  a.status === b.status
  && a.cancelAtPeriodEnd === b.cancelAtPeriodEnd
  && a.providerSubscriptionId === b.providerSubscriptionId
  && a.currentPeriodEnd?.getTime() === b.currentPeriodEnd?.getTime();

/**
 * Devuelve los cobros de una contratación que nunca llegó a estar activa (se reemplazó o canceló
 * y se pagó tarde). Un fallo pasajero se relanza para que Mercado Pago repita la notificación;
 * si rechaza el reembolso para siempre, queda en el registro para revisarlo a mano.
 */
async function refundUngranted(row: BusinessSubscription, paymentId: string | undefined) {
  const { approved } = await listPreapprovalPayments(row.providerSubscriptionId as string);
  for (const payment of new Set([...(paymentId ? [paymentId] : []), ...approved])) {
    try {
      if (await refundPayment(payment)) {
        console.warn("[elite-negocios] Cobro sin suscripción activa reembolsado", { subscription: row.id, payment });
        continue;
      }
    } catch (err) {
      if (!isPermanentRefundError(err)) throw err;
    }
    console.error("[elite-negocios] No se pudo reembolsar un cobro; revisar a mano", { subscription: row.id, payment });
  }
}

export type SyncOptions = {
  approvedPayment?: boolean;
  paymentId?: string;
  /** Una suscripción que Mercado Pago no encuentra es un fallo (credencial de otra cuenta), no una baja. */
  mustExist?: boolean;
};

/** Vuelve a leer la suscripción en Mercado Pago y guarda su estado. Se puede repetir sin riesgo. */
export async function syncBusinessSubscription(id: string, opts: SyncOptions = {}): Promise<{ row: BusinessSubscription; ignored?: string }> {
  let base = await prisma.businessSubscription.findUniqueOrThrow({ where: { id } });
  for (let attempt = 0; attempt < SYNC_ATTEMPTS; attempt += 1) {
    if (!base.providerSubscriptionId) return { row: base, ignored: "no_preapproval" };
    const p = await getPreapproval(base.providerSubscriptionId);
    if (!p && opts.mustExist) throw new Error("Mercado Pago no encuentra la suscripción");
    if (p && p.external_reference !== base.id) return { row: base, ignored: "external_reference" };
    const charged = Boolean(opts.approvedPayment) || (p?.summarized?.charged_quantity ?? 0) >= 1;
    const read = base;
    const next = nextBusinessState(read, p, charged);
    // Antes de guardar: si Mercado Pago no la detiene, la fila sigue abierta y se puede reintentar.
    if (next.stop) await cancelPreapproval(read.providerSubscriptionId as string);

    const saved = await prisma.$transaction(async (tx) => {
      const row = await lockRow(tx, id);
      if (!sameRow(row, read)) return { stale: row };
      const { stop: _stop, ...state } = next;
      return { row: await tx.businessSubscription.update({ where: { id }, data: { ...state, nextChargeAt: p?.status === "authorized" && !next.stop ? parseDate(p.next_payment_date) : null } }) };
    });
    if ("stale" in saved && saved.stale) {
      base = saved.stale;
      continue;
    }
    const row = (saved as { row: BusinessSubscription }).row;

    // Si el reembolso falla, la notificación se repite y se intenta otra vez.
    if (charged && row.status === "CANCELED" && !row.currentPeriodEnd) {
      await refundUngranted(row, opts.approvedPayment ? opts.paymentId : undefined);
    } else if (opts.approvedPayment && (read.status === "CANCELED" || read.cancelAtPeriodEnd)) {
      // También llega así la repetición de un aviso anterior a la cancelación: decide una persona.
      console.error("[elite-negocios] Aviso de cobro en una suscripción ya cancelada; revisar y reembolsar a mano si procede", {
        subscription: row.id,
        payment: opts.paymentId ?? null,
      });
    }
    return { row };
  }
  return { row: base, ignored: "busy" };
}

/**
 * Si un local puede ver lo que solo incluye el Plan Pro (recompra y visitas por día de la semana).
 * Con los cobros apagados nadie puede contratarlo, así que todos lo ven.
 */
export async function hasProFeatures(plazaId: string, storeId: string, now = new Date()) {
  if (!isBusinessBillingOpen()) return true;
  const open = await openBusinessSubscription({ plazaId, storeId });
  if (open?.plan !== "PRO" || open.status !== "ACTIVE" || !open.currentPeriodEnd) return false;
  // La renovación tiene los mismos días de gracia que el estado que ve el locatario.
  const grace = open.cancelAtPeriodEnd ? 0 : PAYMENT_GRACE_MS;
  return open.currentPeriodEnd.getTime() + grace > now.getTime();
}

/** Cierra las cancelaciones cuyo periodo pagado ya terminó, sin esperar ninguna notificación. */
export async function expireBusinessSubscriptions(owner: Owner, now = new Date()) {
  await prisma.businessSubscription.updateMany({
    where: { ...owner, status: "ACTIVE", cancelAtPeriodEnd: true, currentPeriodEnd: { lte: now } },
    data: { status: "CANCELED", cancelAtPeriodEnd: false },
  });
}

/** Un cobro sin registrar no impide cancelar ni ver el plan: se vuelve a leer con el siguiente aviso. */
export const logUnrecorded = (subscription: string) => () =>
  console.error("[elite-negocios] No se pudieron registrar los cobros; revisar antes de facturar", { subscription });

const conflict = (error: string, code: string): Result => ({ status: 409, body: { error, code } });
const IN_PROGRESS = conflict("Ya se está abriendo un pago. Espera un momento e intenta de nuevo.", "CHECKOUT_IN_PROGRESS");

/** Deja libre el lugar para contratar, o devuelve el motivo por el que no se puede. */
async function releaseOpen(open: BusinessSubscription): Promise<Result | null> {
  let row = open;
  if (row.providerSubscriptionId) row = (await syncBusinessSubscription(row.id)).row;
  else if (Date.now() - row.createdAt.getTime() < CREATING_MS) return IN_PROGRESS;

  if (row.status === "ACTIVE") {
    // Pudo activarse apenas en esta consulta.
    if (row.providerSubscriptionId) {
      await recordBusinessPayments(row).catch(logUnrecorded(row.id));
      // Un contracargo termina el plan.
      row = await prisma.businessSubscription.findUniqueOrThrow({ where: { id: row.id } });
      if (row.status === "CANCELED") return null;
    }
    return row.cancelAtPeriodEnd
      ? conflict("Tu plan sigue activo hasta el fin del periodo pagado. Podrás contratar otro cuando termine.", "PLAN_CANCEL_PENDING")
      : conflict("Ya tienes un plan activo. Para cambiarlo, cancélalo y contrata otro cuando termine el periodo pagado.", "PLAN_ACTIVE");
  }
  if (row.status === "CANCELED") return null;
  if (row.providerSubscriptionId) await cancelPreapproval(row.providerSubscriptionId);
  const { count } = await prisma.businessSubscription.updateMany({
    where: { id: row.id, status: row.status },
    data: { status: "CANCELED" },
  });
  // Se pagó justo ahora: gana el pago y la siguiente consulta mostrará su estado.
  return count ? null : IN_PROGRESS;
}

/** Si alguien de ese local o plaza puede entrar a administrar (y cancelar) su plan. */
async function canManage({ plazaId, storeId }: Owner) {
  if (!storeId) return Boolean(await prisma.plaza.count({ where: { id: plazaId, status: { not: "SUSPENDED" } } }));
  return Boolean(await prisma.store.count({ where: { id: storeId, plazaId, active: true, plaza: { status: "ACTIVE" } } }));
}

/** Abre el pago de un plan en Mercado Pago. No activa nada: eso ocurre al confirmarse el cobro. */
export async function startBusinessCheckout(
  owner: Owner,
  choice: { plan: BusinessPlanId; period: BillingPeriod; payerEmail: string; acceptedTerms: string; returnPath: string }
): Promise<Result> {
  if (!isBusinessBillingOpen()) return { status: 503, body: BUSINESS_BILLING_CLOSED_BODY };
  if (choice.acceptedTerms !== publishedTerms()?.version) {
    return conflict("Las condiciones de contratación cambiaron. Actualiza la página y vuelve a leerlas.", "TERMS_CHANGED");
  }
  await expireBusinessSubscriptions(owner);

  let row: BusinessSubscription;
  try {
    const open = await openBusinessSubscription(owner);
    const refusal = open && (await releaseOpen(open));
    if (refusal) return refusal;
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError) throw err;
    return { status: 503, body: mercadoPagoUnavailableBody() };
  }
  const amountCents = planTotalCents(choice.plan, choice.period);
  try {
    row = await prisma.businessSubscription.create({
      // Prueba del consentimiento: qué versión aceptó y cuándo.
      data: { ...owner, plan: choice.plan, period: choice.period, amountCents, termsVersion: choice.acceptedTerms, termsAcceptedAt: new Date() },
    });
  } catch (err) {
    if (isUniqueViolation(err)) return IN_PROGRESS;
    throw err;
  }

  const close = () => prisma.businessSubscription.updateMany({ where: { id: row.id, status: "PENDING" }, data: { status: "CANCELED" } });
  let created: MpPreapproval;
  try {
    created = await createPreapproval({
      reason: `Loyvanta Elite, ${PLAN_NAMES[choice.plan]} (${choice.period === "ANNUAL" ? "anual" : "mensual"})`,
      externalReference: row.id,
      payerEmail: choice.payerEmail,
      backUrl: `${process.env.CLIENT_URL || "http://localhost:3000"}${choice.returnPath}`,
      months: PERIOD_MONTHS[choice.period],
      amountMxn: amountCents / 100,
    });
  } catch {
    // Si Mercado Pago la creó pero no llegó su respuesta, nadie tiene el enlace para pagarla.
    await close();
    return { status: 503, body: mercadoPagoUnavailableBody() };
  }
  if (!isAllowedCheckoutUrl(created.init_point)) {
    await cancelPreapproval(created.id).catch(() => undefined);
    await close();
    console.error("[elite-negocios] Enlace de pago fuera de los dominios permitidos", { subscription: row.id });
    return { status: 502, body: CHECKOUT_URL_INVALID_BODY };
  }
  const { count } = await prisma.businessSubscription.updateMany({
    where: { id: row.id, status: "PENDING" },
    data: { providerSubscriptionId: created.id, checkoutUrl: created.init_point },
  });
  // Mientras respondía Mercado Pago se pudo cancelar, desactivar el local o suspender la plaza.
  if (!count || !(await canManage(owner))) {
    await cancelPreapproval(created.id).catch(() =>
      console.error("[elite-negocios] No se pudo cerrar un pago abierto; cancelarlo en Mercado Pago", { subscription: row.id }));
    await close();
    return conflict("La contratación se canceló antes de abrir el pago.", "CHECKOUT_CANCELED");
  }
  return { status: 200, body: { url: created.init_point } };
}

/** Cancela: Mercado Pago deja de cobrar de inmediato y el plan sigue hasta el fin de lo pagado. */
export async function cancelBusinessSubscription(owner: Owner, now = new Date()): Promise<Result> {
  await expireBusinessSubscriptions(owner, now);
  let open = await openBusinessSubscription(owner);
  if (!open) return conflict("No tienes un plan activo para cancelar.", "NO_SUBSCRIPTION");
  const id = open.id;
  if (!open.cancelAtPeriodEnd && open.providerSubscriptionId) {
    try {
      // Antes se lee Mercado Pago: puede haber una renovación ya pagada que conservar, o estar
      // cancelada desde allá.
      open = (await syncBusinessSubscription(id)).row;
      if (open.status !== "PENDING") {
        await recordBusinessPayments(open).catch(logUnrecorded(id));
        open = await prisma.businessSubscription.findUniqueOrThrow({ where: { id } });
      }
      if (open.status !== "CANCELED" && !open.cancelAtPeriodEnd) await cancelPreapproval(open.providerSubscriptionId as string);
    } catch {
      return { status: 503, body: mercadoPagoUnavailableBody() };
    }
  }
  if (open.status !== "CANCELED" && !open.cancelAtPeriodEnd) {
    await prisma.$transaction(async (tx) => {
      const row = await lockRow(tx, id);
      if (row.status === "CANCELED") return;
      const live = isLive(row, now);
      await tx.businessSubscription.update({
        where: { id: row.id },
        data: { status: live ? "ACTIVE" : "CANCELED", cancelAtPeriodEnd: live },
      });
    });
  }
  return { status: 200, body: { subscription: businessSubscriptionView(await latestBusinessSubscription(owner), now) } };
}

/**
 * Al desactivar un local o suspender una plaza, nadie de ahí puede entrar a cancelar: se detiene
 * la renovación por ellos. Devuelve cuántas no se pudieron detener (quedan en el registro);
 * repetir la desactivación o la suspensión lo intenta de nuevo.
 */
export async function stopRenewals(scope: { plazaId: string; storeId?: string | { not: null } }): Promise<number> {
  const open = await prisma.businessSubscription.findMany({ where: { ...scope, status: { in: OPEN }, cancelAtPeriodEnd: false } });
  if (!open.length) return 0;
  // Si la petición se corta a la mitad, aquí queda la lista completa para revisarla.
  console.warn("[elite-negocios] Deteniendo renovaciones", { subscriptions: open.map((row) => row.id) });
  let failed = 0;
  const stop = async ({ id, plazaId, storeId }: BusinessSubscription) => {
    const { status } = await cancelBusinessSubscription({ plazaId, storeId }).catch(() => ({ status: 500 }));
    if (status === 503 || status === 500) {
      failed += 1;
      console.error("[elite-negocios] No se pudo detener la renovación; cancelarla en Mercado Pago", { subscription: id });
    }
  };
  for (let i = 0; i < open.length; i += STOP_BATCH) await Promise.all(open.slice(i, i + STOP_BATCH).map(stop));
  return failed;
}

/** Lo que ve quien paga. Nunca incluye identificadores de Mercado Pago. */
export function businessSubscriptionView(row: BusinessSubscription | null, now = new Date()) {
  if (!row) return null;
  const overdue = row.status === "ACTIVE" && !row.cancelAtPeriodEnd
    && (!row.currentPeriodEnd || row.currentPeriodEnd.getTime() + PAYMENT_GRACE_MS <= now.getTime());
  // Un pago sin terminar deja de ofrecerse después de una hora, o si los cobros se apagan.
  const payable = row.status === "PENDING" && isBusinessBillingOpen()
    && now.getTime() - row.createdAt.getTime() < PENDING_CHECKOUT_TTL_MS && isAllowedCheckoutUrl(row.checkoutUrl);
  return {
    plan: row.plan,
    planName: PLAN_NAMES[row.plan as BusinessPlanId],
    period: row.period,
    total: row.amountCents / 100,
    status: overdue ? "PAST_DUE" : row.status,
    currentPeriodEnd: row.currentPeriodEnd,
    cancelAtPeriodEnd: row.cancelAtPeriodEnd,
    endedByChargeback: row.status === "CANCELED" && row.endReason === "CHARGEBACK",
    checkoutUrl: payable ? row.checkoutUrl : null,
  };
}
