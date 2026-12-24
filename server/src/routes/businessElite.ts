import { Response, Router } from "express";
import { z } from "zod";
import { eliteCheckoutRateLimit, eliteManageRateLimit, takeEliteSyncSlot } from "../lib/authRateLimit";
import {
  businessSubscriptionView,
  cancelBusinessSubscription,
  expireBusinessSubscriptions,
  isBusinessBillingOpen,
  latestBusinessSubscription,
  Owner,
  startBusinessCheckout,
  syncBusinessSubscription,
} from "../lib/businessBilling";
import { BusinessPlanId, planPrices } from "../lib/businessPlans";
import { plazaOf, scoped } from "../lib/tenant";
import { validationErrorBody } from "../lib/validationError";
import { AuthedRequest, requireRole } from "../middleware/auth";

// Loyvanta Elite de quien paga: el locatario (/retailer/elite, por local) y la administración
// (/admin/elite, por plaza). El local o la plaza salen de la sesión, nunca de la petición.
function eliteRouter(config: {
  role: "retailer" | "admin";
  plans: [BusinessPlanId, ...BusinessPlanId[]];
  returnPath: string;
  account: (req: AuthedRequest) => Promise<{ email: string; owner: Owner }>;
}) {
  const router = Router();
  router.use(requireRole(config.role));

  const checkoutSchema = z.object({
    plan: z.enum(config.plans),
    period: z.enum(["MONTHLY", "ANNUAL"]),
    payerEmail: z.string().trim().email().max(254),
  }).strict();

  router.get("/", async (req: AuthedRequest, res: Response) => {
    const { email, owner } = await config.account(req);
    const now = new Date();
    await expireBusinessSubscriptions(owner, now);
    let row = await latestBusinessSubscription(owner);
    // De regreso del pago, o con la renovación vencida: se pregunta a Mercado Pago sin esperar
    // su notificación, como mucho cada 30 s. Si falla, se muestra lo guardado.
    const due = row?.status === "PENDING" || row?.status === "PAST_DUE"
      || (row?.status === "ACTIVE" && !row.cancelAtPeriodEnd && (!row.currentPeriodEnd || row.currentPeriodEnd <= now));
    if (row?.providerSubscriptionId && due && takeEliteSyncSlot(`negocio:${row.id}`)) {
      row = await syncBusinessSubscription(row.id).then((r) => r.row, () => row);
    }
    res.json({
      available: isBusinessBillingOpen(),
      plans: config.plans.map(planPrices),
      payerEmail: email,
      subscription: businessSubscriptionView(row, now),
    });
  });

  router.post("/checkout", eliteCheckoutRateLimit, async (req: AuthedRequest, res: Response) => {
    const parsed = checkoutSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json(validationErrorBody(parsed.error));
    const { owner } = await config.account(req);
    const result = await startBusinessCheckout(owner, { ...parsed.data, returnPath: config.returnPath });
    res.status(result.status).json(result.body);
  });

  router.post("/cancel", eliteManageRateLimit, async (req: AuthedRequest, res: Response) => {
    const { owner } = await config.account(req);
    const result = await cancelBusinessSubscription(owner);
    res.status(result.status).json(result.body);
  });

  return router;
}

export const retailerEliteRouter = eliteRouter({
  role: "retailer",
  plans: ["BASICO", "PRO"],
  returnPath: "/comercio/dashboard/elite",
  account: async (req) => {
    const { email, storeId } = await scoped(req).retailer.findUniqueOrThrow({ where: { id: req.userId }, select: { email: true, storeId: true } });
    return { email, owner: { plazaId: plazaOf(req), storeId } };
  },
});

export const adminEliteRouter = eliteRouter({
  role: "admin",
  plans: ["PLAZA"],
  returnPath: "/admin/dashboard/elite",
  account: async (req) => {
    const { email } = await scoped(req).admin.findUniqueOrThrow({ where: { id: req.userId }, select: { email: true } });
    return { email, owner: { plazaId: plazaOf(req), storeId: null } };
  },
});
