import { Request, Response } from "express";
import { prisma } from "../lib/prisma";
import { getAuthorizedPayment, getChargebackPayments, getPayment, isMercadoPagoConfigured, isSafeMercadoPagoId, verifyMercadoPagoSignature } from "../lib/mercadopago";
import { syncBusinessSubscription, SyncOptions } from "../lib/businessBilling";
import { recordBusinessPayments } from "../lib/businessInvoicing";
import { syncMercadoPagoSubscription } from "../lib/subscriptions";

const header = (req: Request, name: string) => {
  const value = req.headers[name];
  return typeof value === "string" ? value : undefined;
};
// The raw id as sent (string or safe integer), used for the signature and the
// query/body comparison exactly as Mercado Pago signed it.
const rawId = (value: unknown) =>
  typeof value === "string" ? value : typeof value === "number" && Number.isSafeInteger(value) ? String(value) : undefined;
// An id we may use: digits or safe alphanumerics only, so it can never make a local
// request fail in a way that looks like an answer from Mercado Pago.
const asId = (value: unknown) => {
  const id = rawId(value);
  return id !== undefined && isSafeMercadoPagoId(id) ? id : undefined;
};

// The preapproval belongs to a store or plaza subscription, or to an old member one.
// Returns null when it is not ours.
async function syncPreapproval(preapprovalId: string, opts: SyncOptions = {}): Promise<{ ignored?: string } | null> {
  const business = await prisma.businessSubscription.findUnique({ where: { providerSubscriptionId: preapprovalId }, select: { id: true } });
  if (business) {
    const result = await syncBusinessSubscription(business.id, opts);
    // Si el registro del cobro falla, la notificación se repite.
    if (!result.ignored && result.row.status !== "PENDING") {
      // Sin periodo pagado el cobro ya se reembolsó: solo cuenta lo que informe Mercado Pago.
      await recordBusinessPayments(result.row, opts.approvedPayment && opts.paymentId && result.row.currentPeriodEnd ? { paymentId: opts.paymentId, status: "approved" } : undefined);
    }
    return result;
  }
  const member = await prisma.subscription.findUnique({
    where: { provider_providerSubscriptionId: { provider: "MERCADOPAGO", providerSubscriptionId: preapprovalId } },
    select: { id: true },
  });
  return member && syncMercadoPagoSubscription(member.id, opts);
}

// The documentation names the chargeback topic in more than one way.
const CHARGEBACK_TOPICS = new Set(["chargebacks", "topic_chargebacks_wh"]);

// POST /webhooks/mercadopago. Only a correctly signed, recent notification is acted on,
// and its payload is just a pointer: the preapproval (or authorized payment) is re-read
// from Mercado Pago's API and that state is saved. Mercado Pago retries anything that is
// not 2xx, so: bad signature → 401 (no change), unknown or unrelated ids → 200 (ignored),
// Mercado Pago or database unavailable → 500 (retried later).
export async function handleMercadoPagoWebhook(req: Request, res: Response) {
  const secret = process.env.MERCADOPAGO_WEBHOOK_SECRET;
  if (!secret || !isMercadoPagoConfigured()) {
    return res.status(503).json({ error: "Webhook de Mercado Pago no configurado" });
  }

  const body = (req.body && typeof req.body === "object" ? req.body : {}) as { type?: unknown; data?: { id?: unknown } };
  const queryId = rawId(req.query["data.id"]);
  const bodyId = rawId(body.data?.id);
  if (queryId && bodyId && queryId !== bodyId) return res.status(400).json({ error: "Notificación no válida" });
  const dataId = queryId ?? bodyId;

  const check = verifyMercadoPagoSignature({
    signature: header(req, "x-signature"),
    requestId: header(req, "x-request-id"),
    dataId,
    secret,
  });
  if (!check.ok) return res.status(401).json({ error: "Firma no válida" });

  const type = asId(req.query.type) ?? asId(body.type) ?? asId(req.query.topic);
  const id = asId(dataId);
  if (!id) return res.json({ received: true, ignored: true });

  if (type === "subscription_preapproval") {
    const result = await syncPreapproval(id);
    if (!result) return res.json({ received: true, ignored: true });
    // Concurrent updates kept winning: Mercado Pago retries the notification later.
    if (result.ignored === "busy") return res.status(500).json({ error: "Intenta de nuevo" });
    return res.json({ received: true, ...(result.ignored ? { ignored: true } : {}) });
  }

  if (type === "subscription_authorized_payment") {
    const payment = await getAuthorizedPayment(id);
    const preapprovalId = asId(payment?.preapproval_id);
    if (!preapprovalId) return res.json({ received: true, ignored: true });
    const result = await syncPreapproval(preapprovalId, {
      approvedPayment: payment?.payment?.status === "approved",
      paymentId: asId(payment?.payment?.id),
    });
    if (!result) return res.json({ received: true, ignored: true });
    if (result.ignored === "busy") return res.status(500).json({ error: "Intenta de nuevo" });
    return res.json({ received: true, ...(result.ignored ? { ignored: true } : {}) });
  }

  // Una devolución o un contracargo de un cobro ya registrado.
  if (type === "payment" || (type && CHARGEBACK_TOPICS.has(type))) {
    const ids = type === "payment" ? [id] : await getChargebackPayments(id);
    let known = false;
    let undecided = false;
    for (const paymentId of ids) {
      const payment = await getPayment(paymentId);
      const approved = !payment?.status || payment.status === "approved";
      const registered = await prisma.businessSubscription.findFirst({ where: { payments: { some: { providerPaymentId: paymentId } } } });
      // Nuestra referencia la encuentra aunque el cobro no se haya registrado. Un cobro aprobado
      // sin registrar no se anota aquí: podría estar por devolverse (syncPreapproval lo decide).
      const subscription = registered
        ?? (payment?.external_reference ? await prisma.businessSubscription.findUnique({ where: { id: payment.external_reference } }) : null);
      if (!subscription || (!registered && approved && type === "payment")) continue;
      known = true;
      if (registered || !approved) {
        await recordBusinessPayments(subscription, payment?.status
          ? { paymentId, status: payment.status, amountMxn: payment.transaction_amount, date: payment.date_approved }
          : undefined);
      }
      // El caso existe, pero el cobro aún no lo refleja: Mercado Pago repite el aviso más tarde.
      // Si el plan ya terminó por un contracargo, es que se resolvió a nuestro favor.
      if (type !== "payment" && approved && subscription.endReason !== "CHARGEBACK") undecided = true;
    }
    if (undecided) return res.status(500).json({ error: "Intenta de nuevo" });
    if (!known) return res.json({ received: true, ignored: true });
    return res.json({ received: true });
  }

  res.json({ received: true, ignored: true });
}
