import { Router } from "express";
import { z } from "zod";
import { AuthedRequest, requireRole } from "../middleware/auth";
import { prisma } from "../lib/prisma";
import { isEliteNow } from "../lib/elite";
import { isStripeConfigured } from "../lib/stripe";
import { isMercadoPagoConfigured, ELITE_MP_AMOUNT_MXN, mercadoPagoUnavailableBody } from "../lib/mercadopago";
import {
  cancelMercadoPagoSubscription,
  expireLapsed,
  openSubscription,
  Provider,
  syncMercadoPagoSubscription,
} from "../lib/subscriptions";
import { startEliteCheckout } from "../lib/eliteCheckout";
import { stripeCancel, stripeConfirm, stripeResume } from "./subscription";

// Elite membership for members, with Mercado Pago (default) or Stripe.
const router = Router();
router.use(requireRole("user"));

const PROVIDERS: Record<string, Provider> = { mercadopago: "MERCADOPAGO", stripe: "STRIPE" };
const apiProvider = (p: string | null | undefined) => (p === "MERCADOPAGO" ? "mercadopago" : p === "STRIPE" ? "stripe" : null);

const checkoutSchema = z.object({ provider: z.enum(["mercadopago", "stripe"]).optional() }).strict();

router.get("/", async (req: AuthedRequest, res) => {
  const userId = req.userId as string;
  const now = new Date();
  await expireLapsed(userId, now);
  let open = await openSubscription(userId);
  // Coming back from Mercado Pago, or a renewal date already passed: read Mercado Pago now
  // instead of waiting for the webhook. Errors leave the stored state as it is.
  if (open?.provider === "MERCADOPAGO" && open.providerSubscriptionId
      && (open.status === "PENDING" || (!open.cancelAtPeriodEnd && (!open.currentPeriodEnd || open.currentPeriodEnd <= now)))) {
    try {
      await syncMercadoPagoSubscription(open.id);
      open = await openSubscription(userId);
    } catch {
      /* keep the stored state */
    }
  }
  const latest = open ?? (await prisma.subscription.findFirst({ where: { userId }, orderBy: { updatedAt: "desc" } }));
  const user = await prisma.user.findUniqueOrThrow({ where: { id: userId } });
  const isElite = isEliteNow(user, now);
  const lapsed = user.subscriptionStatus === "ACTIVE" && !isElite;
  const cancelAtPeriodEnd = isElite && user.subscriptionCancelAtPeriodEnd;
  const provider = apiProvider(latest?.provider) ?? (user.stripeSubscriptionId ? "stripe" : null);
  res.json({
    status: lapsed ? "CANCELED" : user.subscriptionStatus,
    isElite,
    renewsAt: user.subscriptionRenewsAt,
    cancelAtPeriodEnd,
    // Stripe can undo a pending cancellation; Mercado Pago cancels the preapproval at once.
    canResume: cancelAtPeriodEnd && provider === "stripe",
    provider,
    pendingCheckout: open?.status === "PENDING" && open.checkoutUrl
      ? { provider: apiProvider(open.provider), url: open.checkoutUrl }
      : null,
    priceMxn: ELITE_MP_AMOUNT_MXN,
    currency: "MXN",
    providers: { mercadopago: isMercadoPagoConfigured(), stripe: isStripeConfigured() },
    defaultProvider: "mercadopago",
  });
});

router.post("/checkout", async (req: AuthedRequest, res) => {
  const parsed = checkoutSchema.safeParse(req.body ?? {});
  if (!parsed.success) return res.status(400).json({ error: "Proveedor de pago no válido" });
  const provider = PROVIDERS[parsed.data.provider ?? "mercadopago"];
  const result = await startEliteCheckout(req.userId as string, provider);
  if (result.status !== 200) return res.status(result.status).json(result.body);
  res.json({ url: result.body.url, provider: apiProvider(provider) });
});

// Stripe's success redirect still confirms through Stripe.
router.get("/confirm", stripeConfirm);

// Canceling keeps Elite until the end of the paid period, with either provider.
router.post("/cancel", async (req: AuthedRequest, res) => {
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

router.post("/resume", async (req: AuthedRequest, res) => {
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
