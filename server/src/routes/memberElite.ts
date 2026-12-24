import { Router } from "express";
import { z } from "zod";
import { AuthedRequest, requireRole } from "../middleware/auth";
import { prisma } from "../lib/prisma";
import { isEliteNow } from "../lib/elite";
import { getStripe, isStripeConfigured } from "../lib/stripe";
import { syncStripeUser } from "../lib/eliteBilling";
import { isMercadoPagoConfigured, ELITE_MP_AMOUNT_MXN, mercadoPagoUnavailableBody } from "../lib/mercadopago";
import { ELITE_BASE_MXN, ELITE_IVA_RATE } from "../lib/elitePrice";
import {
  cancelMercadoPagoSubscription,
  expireLapsed,
  openSubscription,
  Provider,
  syncMercadoPagoSubscription,
} from "../lib/subscriptions";
import { isFreshPending, startEliteCheckout } from "../lib/eliteCheckout";
import { eliteCheckoutRateLimit, eliteManageRateLimit, takeEliteSyncSlot } from "../lib/authRateLimit";
import { memberBilling, requireMemberBilling } from "../lib/memberBilling";
import { CHECKOUT_URL_INVALID_BODY, isAllowedCheckoutUrl, safeCheckoutUrl } from "../lib/checkoutUrl";
import { stripeCancel, stripeConfirm, stripeResume } from "./subscription";

// Elite membership for members, with Mercado Pago (default) or Stripe. Closed to new charges:
// members pay nothing (lib/memberBilling.ts).
const router = Router();
router.use(requireRole("user"));

const PROVIDERS: Record<string, Provider> = { mercadopago: "MERCADOPAGO", stripe: "STRIPE" };
const apiProvider = (p: string | null | undefined) => (p === "MERCADOPAGO" ? "mercadopago" : p === "STRIPE" ? "stripe" : null);

const checkoutSchema = z.object({
  provider: z.enum(["mercadopago", "stripe"]).optional(),
  // «Elegir otra forma de pago»: close the pending checkout first, even if it is recent.
  replacePending: z.boolean().optional(),
}).strict();

router.get("/", async (req: AuthedRequest, res) => {
  const userId = req.userId as string;
  const now = new Date();
  await expireLapsed(userId, now);
  let open = await openSubscription(userId);
  // Coming back from Mercado Pago, or a renewal date already passed: read Mercado Pago now
  // instead of waiting for the webhook, at most once every 30 s per member. Errors leave
  // the stored state as it is.
  if (open?.provider === "MERCADOPAGO" && open.providerSubscriptionId
      && (open.status === "PENDING" || (!open.cancelAtPeriodEnd && (!open.currentPeriodEnd || open.currentPeriodEnd <= now)))
      && takeEliteSyncSlot(userId)) {
    try {
      await syncMercadoPagoSubscription(open.id);
      open = await openSubscription(userId);
    } catch {
      /* keep the stored state */
    }
  }
  const latest = open ?? (await prisma.subscription.findFirst({ where: { userId }, orderBy: { updatedAt: "desc" } }));
  let user = await prisma.user.findUniqueOrThrow({ where: { id: userId } });
  // Stripe renewals, failed charges and cancellations arrive through
  // customer.subscription.updated. If that webhook is missing or late, a paid-through date
  // already passed is read from Stripe here, with the same 30 s limit per member. Errors
  // leave the stored state as it is.
  const stripe = open?.provider === "MERCADOPAGO" ? null : getStripe();
  if (stripe && user.stripeSubscriptionId && !user.subscriptionCancelAtPeriodEnd
      && (user.subscriptionStatus === "ACTIVE" || user.subscriptionStatus === "PAST_DUE")
      && user.subscriptionRenewsAt && user.subscriptionRenewsAt <= now
      && takeEliteSyncSlot(userId)) {
    try {
      await syncStripeUser(stripe, userId, user.stripeSubscriptionId);
      user = await prisma.user.findUniqueOrThrow({ where: { id: userId } });
    } catch {
      /* keep the stored state */
    }
  }
  const isElite = isEliteNow(user, now);
  // ACTIVE but no longer Elite: a pending cancellation whose period ended, or a renewal
  // that was never confirmed (paid-through date plus grace passed).
  const lapsed = user.subscriptionStatus === "ACTIVE" && !isElite;
  const lapsedStatus = user.subscriptionCancelAtPeriodEnd ? "CANCELED" : "PAST_DUE";
  // A pending checkout older than the TTL can no longer be paid: not offered to continue.
  // With member billing closed no payment link is ever handed out.
  const pendingUrl = memberBilling.open && open?.status === "PENDING" && isFreshPending(open, now.getTime()) ? safeCheckoutUrl(open.checkoutUrl) : null;
  const cancelAtPeriodEnd = isElite && user.subscriptionCancelAtPeriodEnd;
  const provider = apiProvider(latest?.provider) ?? (user.stripeSubscriptionId ? "stripe" : null);
  res.json({
    status: lapsed ? lapsedStatus : user.subscriptionStatus,
    isElite,
    renewsAt: user.subscriptionRenewsAt,
    cancelAtPeriodEnd,
    // Stripe can undo a pending cancellation; Mercado Pago cancels the preapproval at once.
    canResume: memberBilling.open && cancelAtPeriodEnd && provider === "stripe",
    provider,
    pendingCheckout: open && pendingUrl ? { provider: apiProvider(open.provider), url: pendingUrl } : null,
    // priceMxn es el total que se cobra, con IVA incluido; el desglose es informativo.
    priceMxn: ELITE_MP_AMOUNT_MXN,
    priceBaseMxn: ELITE_BASE_MXN,
    ivaRate: ELITE_IVA_RATE,
    currency: "MXN",
    providers: { mercadopago: memberBilling.open && isMercadoPagoConfigured(), stripe: memberBilling.open && isStripeConfigured() },
    defaultProvider: "mercadopago",
  });
});

router.post("/checkout", requireMemberBilling, eliteCheckoutRateLimit, async (req: AuthedRequest, res) => {
  const parsed = checkoutSchema.safeParse(req.body ?? {});
  if (!parsed.success) return res.status(400).json({ error: "Proveedor de pago no válido" });
  const provider = PROVIDERS[parsed.data.provider ?? "mercadopago"];
  const result = await startEliteCheckout(req.userId as string, provider, { replacePending: parsed.data.replacePending });
  if (result.status !== 200) return res.status(result.status).json(result.body);
  // Last check before the member is sent to it: https on an allowed payment host only.
  if (!isAllowedCheckoutUrl(result.body.url)) return res.status(502).json(CHECKOUT_URL_INVALID_BODY);
  res.json({ url: result.body.url, provider: apiProvider(provider) });
});

// Stripe's success redirect still confirms through Stripe.
router.get("/confirm", eliteManageRateLimit, stripeConfirm);

// Canceling keeps Elite until the end of the paid period, with either provider.
router.post("/cancel", eliteManageRateLimit, async (req: AuthedRequest, res) => {
  const userId = req.userId as string;
  await expireLapsed(userId);
  const open = await openSubscription(userId);
  if (open?.provider !== "MERCADOPAGO") return stripeCancel(req, res);
  try {
    res.json(await cancelMercadoPagoSubscription(open.id));
  } catch {
    res.status(503).json(mercadoPagoUnavailableBody());
  }
});

router.post("/resume", requireMemberBilling, eliteManageRateLimit, async (req: AuthedRequest, res) => {
  const open = await openSubscription(req.userId as string);
  if (open?.provider === "MERCADOPAGO") {
    return res.status(409).json({
      error: "Con Mercado Pago no se puede reanudar una cancelación. Conservas Elite hasta el fin del periodo pagado y después puedes suscribirte de nuevo.",
      code: "RESUME_NOT_SUPPORTED",
    });
  }
  return stripeResume(req, res);
});

export default router;
