import { BusinessPayment, BusinessSubscription, BusinessTaxProfile, Prisma } from "@prisma/client";
import { z } from "zod";
import { BusinessPlanId, PLAN_NAMES } from "./businessPlans";
import { ELITE_IVA_PERCENT } from "./elitePrice";
import { isMercadoPagoConfigured, listPreapprovalCharges, MpCharge, cancelPreapproval, getPreapproval } from "./mercadopago";
import { prisma } from "./prisma";

// Facturación de Loyvanta Elite: datos fiscales de quien paga y qué cobros ya tienen factura.
// Loyvanta no emite el CFDI: la plataforma lo hace fuera (portal del SAT o su contador) y aquí
// solo registra el folio fiscal.

/** Regímenes del catálogo c_RegimenFiscal del SAT que puede tener quien recibe la factura. */
const REGIMES: Record<string, { name: string; fisica?: true; moral?: true; expenses?: true }> = {
  "601": { name: "General de Ley Personas Morales", moral: true, expenses: true },
  "603": { name: "Personas Morales con Fines no Lucrativos", moral: true, expenses: true },
  "605": { name: "Sueldos y Salarios e Ingresos Asimilados a Salarios", fisica: true },
  "606": { name: "Arrendamiento", fisica: true, expenses: true },
  "607": { name: "Enajenación o Adquisición de Bienes", fisica: true },
  "608": { name: "Demás ingresos", fisica: true },
  "611": { name: "Ingresos por Dividendos (socios y accionistas)", fisica: true },
  "612": { name: "Personas Físicas con Actividades Empresariales y Profesionales", fisica: true, expenses: true },
  "614": { name: "Ingresos por intereses", fisica: true },
  "615": { name: "Ingresos por obtención de premios", fisica: true },
  "616": { name: "Sin obligaciones fiscales", fisica: true },
  "620": { name: "Sociedades Cooperativas de Producción que difieren sus ingresos", moral: true, expenses: true },
  "621": { name: "Incorporación Fiscal", fisica: true, expenses: true },
  "622": { name: "Actividades Agrícolas, Ganaderas, Silvícolas y Pesqueras", moral: true, expenses: true },
  "623": { name: "Opcional para Grupos de Sociedades", moral: true, expenses: true },
  "624": { name: "Coordinados", moral: true, expenses: true },
  "625": { name: "Actividades Empresariales a través de Plataformas Tecnológicas", fisica: true, expenses: true },
  "626": { name: "Régimen Simplificado de Confianza", fisica: true, moral: true, expenses: true },
};
const CFDI_USES: Record<string, string> = { G03: "Gastos en general", S01: "Sin efectos fiscales" };

export const RFC = /^[A-ZÑ&]{3,4}\d{2}(0[1-9]|1[0-2])(0[1-9]|[12]\d|3[01])[A-Z0-9]{2}[0-9A]$/;
/** RFC genéricos del SAT: la factura no quedaría a nombre de quien paga. */
const GENERIC_RFC = new Set(["XAXX010101000", "XEXX010101000"]);

export const taxProfileSchema = z.object({
  taxId: z.string().trim().toUpperCase().regex(RFC, "escribe un RFC de 12 o 13 caracteres")
    .refine((v) => !GENERIC_RFC.has(v), "usa tu propio RFC, no el genérico"),
  legalName: z.string().trim().min(2, "escribe el nombre como aparece en tu constancia").max(254),
  taxRegime: z.string().refine((v) => Object.hasOwn(REGIMES, v), "elige tu régimen fiscal"),
  postalCode: z.string().trim().regex(/^\d{5}$/, "escribe los 5 dígitos"),
  cfdiUse: z.enum(["G03", "S01"]),
  email: z.string().trim().email("escribe un correo válido").max(254),
}).strict().superRefine((p, ctx) => {
  const regime = Object.hasOwn(REGIMES, p.taxRegime) ? REGIMES[p.taxRegime] : undefined;
  if (!regime) return;
  const issue = (path: string, message: string) => ctx.addIssue({ code: z.ZodIssueCode.custom, path: [path], message });
  // 12 caracteres: persona moral; 13: persona física.
  if (!(p.taxId.length === 12 ? regime.moral : regime.fisica)) issue("taxRegime", "no corresponde al tipo de persona de tu RFC");
  if (p.cfdiUse === "G03" && !regime.expenses) issue("cfdiUse", "tu régimen solo admite «Sin efectos fiscales»");
});
export type TaxProfileInput = z.infer<typeof taxProfileSchema>;

/** Opciones para el formulario, según el tipo de persona. */
export const taxOptions = {
  regimes: Object.entries(REGIMES).map(([id, r]) => ({ id, name: r.name, fisica: Boolean(r.fisica), moral: Boolean(r.moral), expenses: Boolean(r.expenses) })),
  uses: Object.entries(CFDI_USES).map(([id, name]) => ({ id, name })),
};

type Owner = { plazaId: string; storeId: string | null };

export const findTaxProfile = (owner: Owner) => prisma.businessTaxProfile.findFirst({ where: owner });

export async function saveTaxProfile(owner: Owner, data: TaxProfileInput) {
  const update = () => prisma.businessTaxProfile.updateMany({ where: owner, data });
  if ((await update()).count) return;
  try {
    await prisma.businessTaxProfile.create({ data: { ...owner, ...data } });
  } catch (err) {
    // Otra petición lo creó al mismo tiempo: gana la última.
    if (!(err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002")) throw err;
    await update();
  }
}

export function taxProfileView(p: BusinessTaxProfile | null) {
  return p && { taxId: p.taxId, legalName: p.legalName, taxRegime: p.taxRegime, postalCode: p.postalCode, cfdiUse: p.cfdiUse, email: p.email };
}

const PAYMENT_STATUS: Record<string, string> = { approved: "APPROVED", refunded: "REFUNDED", charged_back: "CHARGED_BACK", in_mediation: "CHARGED_BACK" };

/**
 * Registra los cobros de una suscripción tal como los informa Mercado Pago, y los devuelve. Se puede
 * repetir: un cobro ya registrado solo cambia de estado. `seen` es el cobro del aviso que se atiende,
 * por si la búsqueda de Mercado Pago todavía no lo incluye o va atrasada. Un contracargo termina el plan.
 */
export async function recordBusinessPayments(sub: BusinessSubscription, seen?: { paymentId: string; status: string; amountMxn?: number | null; date?: string | null }): Promise<MpCharge[]> {
  if (!sub.providerSubscriptionId) return [];
  const readAt = new Date();
  const charges = await listPreapprovalCharges(sub.providerSubscriptionId);
  const listed = seen && charges.find((c) => c.paymentId === seen.paymentId);
  if (seen && !listed) {
    charges.push({ paymentId: seen.paymentId, status: seen.status, amountMxn: seen.amountMxn || null, date: seen.date ? new Date(seen.date) : null });
  } else if (seen && listed && seen.status !== "approved") {
    // Un aviso de cobro aprobado puede llegar después de su devolución: ahí manda la búsqueda.
    listed.status = seen.status;
  }
  for (const charge of charges) {
    const status = PAYMENT_STATUS[charge.status];
    if (!status) continue;
    const { providerPaymentId } = await prisma.businessPayment.upsert({
      where: { providerPaymentId: charge.paymentId },
      update: {},
      create: {
        providerPaymentId: charge.paymentId,
        plazaId: sub.plazaId,
        subscriptionId: sub.id,
        status,
        amountCents: charge.amountMxn ? Math.round(charge.amountMxn * 100) : sub.amountCents,
        paidAt: charge.date ?? new Date(),
      },
    });
    // Una devolución es definitiva, y una lectura que termina tarde no pisa un estado más nuevo.
    await prisma.businessPayment.updateMany({
      where: { providerPaymentId, status: { notIn: [status, "REFUNDED"] }, updatedAt: { lte: readAt } },
      data: { status },
    });
  }
  // Una mediación abierta (in_mediation) todavía no lo es.
  if (charges.some((c) => c.status === "charged_back")) await endForChargeback(sub.id);
  return charges;
}

/** Quien desconoce un cobro ante su banco pierde el plan de inmediato y no se le vuelve a cobrar. */
async function endForChargeback(id: string) {
  const row = await prisma.businessSubscription.findUniqueOrThrow({ where: { id } });
  if (row.status === "CANCELED") return;
  // Primero en Mercado Pago: si no responde, la fila sigue abierta y se reintenta con el aviso.
  if (!row.cancelAtPeriodEnd && row.providerSubscriptionId) {
    const preapproval = await getPreapproval(row.providerSubscriptionId);
    if (preapproval && preapproval.status !== "cancelled") await cancelPreapproval(row.providerSubscriptionId);
  }
  const { count } = await prisma.businessSubscription.updateMany({
    where: { id, status: { not: "CANCELED" } },
    data: { status: "CANCELED", cancelAtPeriodEnd: false, nextChargeAt: null, endReason: "CHARGEBACK" },
  });
  if (count) console.warn("[elite-negocios] Plan terminado por un contracargo", { subscription: id });
}

/** El total cobrado, separado en subtotal e IVA. */
export function splitIva(totalCents: number) {
  const base = Math.round((totalCents * 100) / (100 + ELITE_IVA_PERCENT));
  return { base: base / 100, iva: (totalCents - base) / 100, total: totalCents / 100 };
}

type PaymentWithPlan = BusinessPayment & { subscription: { plan: string; period: string } };

const paymentView = (p: PaymentWithPlan) => ({
  id: p.id,
  planName: PLAN_NAMES[p.subscription.plan as BusinessPlanId],
  period: p.subscription.period,
  paidAt: p.paidAt,
  status: p.status,
  ...splitIva(p.amountCents),
  invoiceUuid: p.invoiceUuid,
  invoicedAt: p.invoicedAt,
});

/** Lo que ve quien paga: sus últimos cobros y si ya tienen factura. */
export async function ownerPayments({ plazaId, storeId }: Owner) {
  const rows = await prisma.businessPayment.findMany({
    where: { plazaId, subscription: { storeId } },
    include: { subscription: { select: { plan: true, period: true } } },
    orderBy: [{ paidAt: "desc" }, { id: "desc" }],
    take: 24,
  });
  return rows.map(paymentView);
}

// ---------- Plataforma ----------

export const INVOICE_FILTERS = {
  pending: { status: "APPROVED", invoiceUuid: null },
  invoiced: { status: "APPROVED", invoiceUuid: { not: null } },
  // Devueltos o con contracargo: si ya tenían factura, hay que corregirla.
  refunded: { status: { not: "APPROVED" } },
} satisfies Record<string, Prisma.BusinessPaymentWhereInput>;
export type InvoiceFilter = keyof typeof INVOICE_FILTERS;

const PAGE_SIZE = 25;

export async function platformPayments(filter: InvoiceFilter, page: number) {
  const where = INVOICE_FILTERS[filter];
  const [total, rows] = await Promise.all([
    prisma.businessPayment.count({ where }),
    prisma.businessPayment.findMany({
      where,
      include: {
        plaza: { select: { name: true } },
        subscription: { select: { plan: true, period: true, storeId: true, store: { select: { name: true } } } },
      },
      // Por facturar: primero lo más antiguo, que es lo más urgente.
      orderBy: filter === "pending" ? [{ paidAt: "asc" }, { id: "asc" }] : [{ paidAt: "desc" }, { id: "desc" }],
      skip: (page - 1) * PAGE_SIZE,
      take: PAGE_SIZE,
    }),
  ]);
  const profiles = await prisma.businessTaxProfile.findMany({ where: { plazaId: { in: [...new Set(rows.map((r) => r.plazaId))] } } });
  return {
    page,
    pages: Math.max(1, Math.ceil(total / PAGE_SIZE)),
    total,
    payments: rows.map((r) => ({
      ...paymentView(r),
      providerPaymentId: r.providerPaymentId,
      plaza: r.plaza.name,
      store: r.subscription.store?.name ?? null,
      invoiceTaxId: r.invoiceTaxId,
      replacedInvoiceUuids: r.replacedInvoiceUuids,
      taxProfile: taxProfileLabels(profiles.find((p) => p.plazaId === r.plazaId && p.storeId === r.subscription.storeId) ?? null),
    })),
  };
}

function taxProfileLabels(p: BusinessTaxProfile | null) {
  return p && {
    ...taxProfileView(p),
    taxRegime: `${p.taxRegime} ${REGIMES[p.taxRegime]?.name ?? ""}`.trim(),
    cfdiUse: `${p.cfdiUse} ${CFDI_USES[p.cfdiUse] ?? ""}`.trim(),
  };
}

const DAY_MS = 24 * 60 * 60 * 1000;
const CHECK_BATCH = 60;
const CHECK_PARALLEL = 5;
/** Lo comprobado hace menos de esto no se vuelve a leer. */
const CHECK_FRESH_MS = 60_000;

/**
 * Vuelve a leer en Mercado Pago las suscripciones que todavía pueden cambiar, por si un aviso no
 * llegó: cobros sin registrar, devoluciones y contracargos. Empieza por las que llevan más tiempo
 * sin comprobarse; `remaining` son las que faltan.
 */
export async function checkPayments(sync: (id: string, opts: { mustExist: true }) => Promise<{ row: BusinessSubscription }>, now = new Date()) {
  const where: Prisma.BusinessSubscriptionWhereInput = {
    providerSubscriptionId: { not: null },
    AND: [
      { OR: [{ paymentsCheckedAt: null }, { paymentsCheckedAt: { lt: new Date(now.getTime() - CHECK_FRESH_MS) } }] },
      // Un contracargo puede llegar meses después del cobro.
      { OR: [{ currentPeriodEnd: { gt: new Date(now.getTime() - 180 * DAY_MS) } }, { currentPeriodEnd: null, createdAt: { gt: new Date(now.getTime() - 60 * DAY_MS) } }] },
    ],
  };
  const queue = await prisma.businessSubscription.findMany({
    where,
    select: { id: true },
    orderBy: [{ paymentsCheckedAt: { sort: "asc", nulls: "first" } }, { id: "asc" }],
    take: CHECK_BATCH,
  });
  let failed = 0;
  const next = queue.values();
  const worker = async () => {
    for (const { id } of next) {
      try {
        const { row } = await sync(id, { mustExist: true });
        if (row.status !== "PENDING") await recordBusinessPayments(row);
        await prisma.businessSubscription.updateMany({ where: { id }, data: { paymentsCheckedAt: now } });
      } catch {
        failed += 1;
      }
    }
  };
  await Promise.all(Array.from({ length: CHECK_PARALLEL }, worker));
  return { checked: queue.length - failed, failed, remaining: (await prisma.businessSubscription.count({ where })) - failed };
}

export const PUBLIC_RFC = "XAXX010101000";
type InvoiceResult = { status: number; body: Record<string, unknown> };
const refuse = (status: number, code: string, error: string): InvoiceResult => ({ status, body: { error, code } });

export type InvoiceInput = {
  uuid: string;
  /** RFC a cuyo nombre se emitió; el de público en general indica una factura global. */
  taxId: string;
  /** Se confirma un RFC que no es el actual del cliente: los cambió después de emitirse la factura. */
  otherTaxId: boolean;
  /** El folio que mostraba la pantalla: si otra persona registró uno mientras tanto, no se pisa. */
  previousUuid: string | null;
  /** Se registra a sabiendas de que el cobro se devolvió, para no perder de vista esa factura. */
  refunded: boolean;
};

/** Registra el folio fiscal de la factura de un cobro. Una factura global comparte folio entre cobros. */
export async function recordInvoice(
  id: string,
  { uuid, taxId, otherTaxId, previousUuid, refunded }: InvoiceInput,
  audit: (tx: Prisma.TransactionClient, plazaId: string) => Promise<void>
): Promise<InvoiceResult> {
  const payment = await prisma.businessPayment.findUnique({ where: { id }, include: { subscription: true } });
  if (!payment) return refuse(404, "NOT_FOUND", "Cobro no encontrado.");
  // Se pudo devolver desde el panel de Mercado Pago sin que llegara un aviso.
  if (!refunded && isMercadoPagoConfigured()) {
    let charge: MpCharge | undefined;
    try {
      charge = (await recordBusinessPayments(payment.subscription)).find((c) => c.paymentId === payment.providerPaymentId);
    } catch {
      return refuse(503, "MERCADOPAGO_UNAVAILABLE", "No pudimos comprobar el cobro en Mercado Pago. Intenta de nuevo en unos minutos.");
    }
    if (!charge || !PAYMENT_STATUS[charge.status]) {
      return refuse(409, "PAYMENT_UNCONFIRMED", "Mercado Pago no confirma que este cobro siga aprobado. Revísalo en tu panel antes de registrar la factura.");
    }
  }
  const { plazaId, storeId } = payment.subscription;
  const global = taxId === PUBLIC_RFC;
  if (!global && !otherTaxId && taxId !== payment.invoiceTaxId && taxId !== (await findTaxProfile({ plazaId, storeId }))?.taxId) {
    return refuse(409, "TAX_PROFILE_CHANGED", "Este cliente cambió sus datos fiscales. Actualiza la lista y comprueba a nombre de quién está la factura.");
  }

  return prisma.$transaction(async (tx) => {
    // Un folio pertenece a un solo cobro, salvo el de una factura global. El bloqueo evita que
    // dos registros simultáneos usen el mismo.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`invoice:${uuid}`}))`;
    const used = await tx.businessPayment.findFirst({
      where: { invoiceUuid: uuid, id: { not: id }, ...(global ? { invoiceTaxId: { not: PUBLIC_RFC } } : {}) },
      select: { id: true },
    });
    if (used) return refuse(409, "INVOICE_USED", "Ese folio fiscal ya está registrado en otro cobro.");
    const { count } = await tx.businessPayment.updateMany({
      where: { id, invoiceUuid: previousUuid, status: refunded ? { not: "APPROVED" } : "APPROVED" },
      data: {
        invoiceUuid: uuid,
        invoiceTaxId: taxId,
        invoicedAt: new Date(),
        ...(previousUuid && previousUuid !== uuid ? { replacedInvoiceUuids: { push: previousUuid } } : {}),
      },
    });
    if (!count) {
      const current = await tx.businessPayment.findUniqueOrThrow({ where: { id } });
      return !refunded && current.status !== "APPROVED"
        ? refuse(409, "PAYMENT_REFUNDED", "Este cobro se devolvió o está en disputa: no se factura. Si ya emitiste la factura, registra su folio en «Devueltos y contracargos».")
        : refuse(409, "INVOICE_CHANGED", "Este cobro cambió mientras lo revisabas. Actualiza la lista antes de continuar.");
    }
    await audit(tx, plazaId);
    return { status: 200, body: { ok: true } };
  });
}
