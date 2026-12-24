import { BusinessSubscription, Prisma } from "@prisma/client";
import { syncBusinessSubscription } from "./businessBilling";
import { BusinessPlanId, PLAN_NAMES } from "./businessPlans";
import { escapeHtml, isMailConfigured, Mail, sendMail } from "./mail";
import { prisma } from "./prisma";

// Aviso de cada renovación automática de Loyvanta Elite, para que quien paga pueda cancelar antes
// sin penalización. La ley pide al menos cinco días naturales (art. 76 Bis de la LFPC); se avisa
// desde siete para tener margen si un envío falla. Lo dispara una tarea diaria (POST /jobs/...).

const DAY_MS = 24 * 60 * 60 * 1000;
export const NOTICE_DAYS = 7;
export const LEGAL_DAYS = 5;
/** Lo que muestra la plataforma: un poco antes de que toque avisar. */
const UPCOMING_DAYS = 10;
/** La fecha de Mercado Pago puede moverse unos días: es la misma renovación, no otro aviso. */
const SAME_RENEWAL_MS = 10 * DAY_MS;
/** Un envío que no terminó (se cayó el proceso) se vuelve a intentar pasado este tiempo. */
const CLAIM_MS = 15 * 60_000;
const PARALLEL = 5;
/** Cloud Run corta la petición a los 60 s: pasado este tiempo no se empiezan más. */
const BUDGET_MS = 25_000;
/** Una renovación vencida hace más de esto ya no se está intentando cobrar. */
const OVERDUE_DAYS = 35;

const after = (date: Date, ms: number) => new Date(date.getTime() + ms);

/** Un plan con un pago rechazado también se vuelve a cobrar: Mercado Pago no lo cancela solo. */
const RENEWING_STATUS = ["ACTIVE", "PAST_DUE"];

/**
 * Lo que puede renovarse pronto según lo último que se supo. Incluye fechas ya vencidas: si se
 * perdió el aviso del último cobro, la fecha guardada es la del periodo anterior.
 */
function renewing(now: Date, days: number): Prisma.BusinessSubscriptionWhereInput {
  const range = { gt: after(now, -OVERDUE_DAYS * DAY_MS), lte: after(now, days * DAY_MS) };
  return {
    status: { in: RENEWING_STATUS },
    cancelAtPeriodEnd: false,
    providerSubscriptionId: { not: null },
    OR: [{ nextChargeAt: range }, { currentPeriodEnd: range }, { nextChargeAt: null, currentPeriodEnd: null }],
  };
}

const chargeDate = (sub: { nextChargeAt: Date | null; currentPeriodEnd: Date | null }) => sub.nextChargeAt ?? sub.currentPeriodEnd;
const isSame = (a: Date, b: Date) => Math.abs(a.getTime() - b.getTime()) < SAME_RENEWAL_MS;
const sameRenewal = (renewsAt: Date) => ({ gt: after(renewsAt, -SAME_RENEWAL_MS), lt: after(renewsAt, SAME_RENEWAL_MS) });

/** Quienes pueden cancelar: la cuenta del local o la administración de la plaza. */
async function recipientsOf({ plazaId, storeId }: BusinessSubscription) {
  const accounts = storeId
    ? await prisma.retailer.findMany({ where: { storeId, store: { plazaId } }, select: { email: true } })
    : await prisma.admin.findMany({ where: { plazaId }, select: { email: true }, orderBy: { email: "asc" } });
  return accounts.map((a) => a.email);
}

/** Aparta el envío para que dos ejecuciones a la vez no avisen dos veces. */
async function claim(sub: BusinessSubscription, renewsAt: Date, recipients: string[]) {
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "BusinessSubscription" WHERE id = ${sub.id} FOR UPDATE`;
    const now = new Date();
    // Se pudo cancelar mientras tanto.
    if (!(await tx.businessSubscription.count({ where: { id: sub.id, status: { in: RENEWING_STATUS }, cancelAtPeriodEnd: false } }))) return null;
    const last = await tx.businessRenewalNotice.findFirst({
      where: { subscriptionId: sub.id, renewsAt: sameRenewal(renewsAt) },
      orderBy: { claimedAt: "desc" },
    });
    if (last?.sentAt || (last && last.claimedAt > after(now, -CLAIM_MS))) return null;
    const data = { renewsAt, recipients, amountCents: sub.amountCents, claimedAt: now };
    return last
      ? tx.businessRenewalNotice.update({ where: { id: last.id }, data })
      : tx.businessRenewalNotice.create({ data: { ...data, plazaId: sub.plazaId, subscriptionId: sub.id } });
  });
}

const longDate = (date: Date) =>
  date.toLocaleDateString("es-MX", { day: "numeric", month: "long", year: "numeric", timeZone: "America/Mexico_City" });
const pesos = (cents: number) =>
  `$${(cents / 100).toLocaleString("es-MX", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} MXN`;

export function renewalMail(input: { plan: string; period: string; amountCents: number; renewsAt: Date; keptUntil: Date | null; name: string; isStore: boolean }): Omit<Mail, "to"> {
  const plan = PLAN_NAMES[input.plan as BusinessPlanId];
  const date = longDate(input.renewsAt);
  const url = `${process.env.CLIENT_URL || "http://localhost:3000"}/${input.isStore ? "comercio" : "admin"}/dashboard/elite`;
  const lines = [
    `El ${plan} de ${input.name} se renueva el ${date}.`,
    `Ese día Mercado Pago cobrará ${pesos(input.amountCents)}, IVA incluido, por ${input.period === "ANNUAL" ? "un año" : "un mes"} más. Si quieres continuar, no tienes que hacer nada.`,
    `Si no quieres renovar, cancela antes de esa fecha desde tu portal, sin penalización.${input.keptUntil ? ` Conservas el plan hasta el ${longDate(input.keptUntil)}.` : ""}`,
  ];
  const help = "¿Tienes dudas? Escríbenos a hola@loyvanta.com.mx.";
  return {
    subject: `Tu ${plan} de Loyvanta se renueva el ${date}`,
    text: [...lines, `Ver o cancelar tu plan: ${url}`, help].join("\n\n"),
    html: `<!doctype html><html lang="es"><body style="margin:0;padding:24px;background:#f8faf8;font-family:Arial,sans-serif;font-size:16px;line-height:1.5;color:#191c1b">
<div style="max-width:560px;margin:0 auto;padding:24px;background:#ffffff;border:1px solid #c0c9c3;border-radius:12px">
<p style="margin:0 0 16px;font-size:20px;font-weight:bold;color:#003925">Loyvanta</p>
${lines.map((line) => `<p style="margin:0 0 16px">${escapeHtml(line)}</p>`).join("\n")}
<p style="margin:0 0 16px"><a href="${escapeHtml(url)}" style="display:inline-block;padding:12px 20px;background:#003925;color:#ffffff;text-decoration:none;border-radius:8px">Ver o cancelar mi plan</a></p>
<p style="margin:0;font-size:14px;color:#404944">${escapeHtml(help)}</p>
</div></body></html>`,
  };
}

/** Motivo fijo de un fallo: se registra sin direcciones ni el mensaje del servidor SMTP, que puede incluirlas. */
type Reason = "NO_ACCOUNT" | "MERCADOPAGO" | "MAIL";
class NoticeError extends Error {
  constructor(readonly reason: Reason) { super(reason); }
}

async function notify(id: string, now: Date): Promise<boolean> {
  // Se pudo cancelar en Mercado Pago, o cambiar la fecha.
  const { row, ignored } = await syncBusinessSubscription(id, { mustExist: true }).catch(() => { throw new NoticeError("MERCADOPAGO"); });
  if (ignored) throw new NoticeError("MERCADOPAGO");
  const renewsAt = chargeDate(row);
  if (!RENEWING_STATUS.includes(row.status) || row.cancelAtPeriodEnd || !renewsAt || renewsAt <= now || renewsAt > after(now, NOTICE_DAYS * DAY_MS)) return false;
  const recipients = await recipientsOf(row);
  if (!recipients.length) throw new NoticeError("NO_ACCOUNT");
  const owner = await prisma.plaza.findUniqueOrThrow({
    where: { id: row.plazaId },
    select: { name: true, stores: { where: { id: row.storeId ?? "" }, select: { name: true } } },
  });
  const notice = await claim(row, renewsAt, recipients);
  if (!notice) return false;
  // Con un pago atrasado el periodo pagado ya terminó: no hay plan que conservar.
  const periodEnd = row.currentPeriodEnd ?? renewsAt;
  const keptUntil = periodEnd > now ? periodEnd : null;
  const mail = renewalMail({ ...row, renewsAt, keptUntil, name: owner.stores[0]?.name ?? owner.name, isStore: Boolean(row.storeId) });
  let accepted: string[];
  try {
    accepted = await sendMail({ to: recipients, ...mail });
  } catch {
    // Queda libre para el siguiente intento.
    await prisma.businessRenewalNotice.updateMany({ where: { id: notice.id, sentAt: null }, data: { claimedAt: new Date(0) } });
    throw new NoticeError("MAIL");
  }
  await prisma.businessRenewalNotice.update({ where: { id: notice.id }, data: { sentAt: new Date(), recipients: accepted } });
  return true;
}

/**
 * Avisa de las renovaciones próximas que faltan. Se puede repetir: cada una se avisa una vez.
 * `withoutAccount` son los fallos que no se arreglan reintentando; `remaining`, lo que no dio tiempo.
 */
export async function sendRenewalNotices(now = new Date(), budgetMs = BUDGET_MS) {
  if (!isMailConfigured()) throw new Error("El correo no está configurado");
  const deadline = Date.now() + budgetMs;
  const rows = await prisma.businessSubscription.findMany({
    where: renewing(now, NOTICE_DAYS),
    select: {
      id: true, nextChargeAt: true, currentPeriodEnd: true,
      notices: { where: { sentAt: { not: null } }, select: { renewsAt: true }, orderBy: { renewsAt: "desc" }, take: 1 },
    },
    orderBy: [{ currentPeriodEnd: "asc" }, { id: "asc" }],
  });
  const due = rows.filter((r) => {
    const date = chargeDate(r);
    return !date || date <= now || !r.notices[0] || !isSame(r.notices[0].renewsAt, date);
  });

  const result = { sent: 0, failed: 0, withoutAccount: 0, remaining: due.length };
  const queue = due.values();
  const worker = async () => {
    while (Date.now() < deadline) {
      const next = queue.next();
      if (next.done) return;
      const { id } = next.value;
      result.remaining -= 1;
      try {
        if (await notify(id, now)) result.sent += 1;
      } catch (err) {
        const reason = err instanceof NoticeError ? err.reason : "OTHER";
        result.failed += 1;
        if (reason === "NO_ACCOUNT") result.withoutAccount += 1;
        console.error("[elite-negocios] No se pudo avisar una renovación", { subscription: id, reason });
      }
    }
  };
  await Promise.all(Array.from({ length: PARALLEL }, worker));
  return result;
}

/** Las renovaciones próximas, o vencidas sin confirmar, y si ya se avisaron. Para la plataforma. */
export async function upcomingRenewals(now = new Date()) {
  const rows = await prisma.businessSubscription.findMany({
    where: renewing(now, UPCOMING_DAYS),
    include: {
      plaza: { select: { name: true } },
      store: { select: { name: true } },
      notices: { where: { sentAt: { not: null } }, orderBy: { renewsAt: "desc" }, take: 1 },
    },
    orderBy: [{ currentPeriodEnd: "asc" }, { id: "asc" }],
    take: 200,
  });
  // Un plan atrasado puede tener vencido el periodo y el próximo cobro todavía lejos.
  return rows.filter((r) => (chargeDate(r) ?? now) <= after(now, UPCOMING_DAYS * DAY_MS)).map((r) => {
    const renewsAt = chargeDate(r) ?? now;
    const last = r.notices[0];
    const sentAt = last && isSame(last.renewsAt, renewsAt) ? last.sentAt : null;
    return {
      id: r.id,
      plaza: r.plaza.name,
      store: r.store?.name ?? null,
      planName: PLAN_NAMES[r.plan as BusinessPlanId],
      total: r.amountCents / 100,
      renewsAt,
      sentAt,
      // Ya toca avisar: antes, enviar a mano no haría nada.
      due: !sentAt && renewsAt <= after(now, NOTICE_DAYS * DAY_MS),
      // Sin aviso, o avisada con menos días de los que pide la ley.
      late: (sentAt ?? now) > after(renewsAt, -LEGAL_DAYS * DAY_MS),
    };
  });
}
