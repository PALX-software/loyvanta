import { Response, Router } from "express";
import { z } from "zod";
import { eliteCheckoutRateLimit, eliteManageRateLimit, takeEliteSyncSlot } from "../lib/authRateLimit";
import {
  BUSINESS_BILLING_CLOSED_BODY,
  businessSubscriptionView,
  cancelBusinessSubscription,
  expireBusinessSubscriptions,
  isBusinessBillingOpen,
  latestBusinessSubscription,
  logUnrecorded,
  Owner,
  startBusinessCheckout,
  syncBusinessSubscription,
} from "../lib/businessBilling";
import { findTaxProfile, ownerPayments, recordBusinessPayments, saveTaxProfile, taxOptions, taxProfileSchema, taxProfileView } from "../lib/businessInvoicing";
import { BusinessPlanId, planPrices } from "../lib/businessPlans";
import { publishedTerms } from "../lib/businessTerms";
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
    // Versión de las condiciones que se mostró y se aceptó.
    acceptedTerms: z.string().min(1).max(40),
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
      const { id } = row;
      row = await syncBusinessSubscription(id).then(async (r) => {
        if (!r.ignored && r.row.status !== "PENDING") await recordBusinessPayments(r.row).catch(logUnrecorded(id));
        // Un contracargo termina el plan.
        return latestBusinessSubscription(owner);
      }, () => row);
    }
    res.json({
      available: isBusinessBillingOpen(),
      plans: config.plans.map(planPrices),
      payerEmail: email,
      terms: publishedTerms(),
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

  // Datos fiscales y cobros con su factura.
  const invoicing = async (owner: Owner) => ({
    profile: taxProfileView(await findTaxProfile(owner)),
    payments: await ownerPayments(owner),
    options: taxOptions,
  });

  router.get("/billing", async (req: AuthedRequest, res: Response) => {
    res.set("Cache-Control", "no-store");
    res.json(await invoicing((await config.account(req)).owner));
  });

  router.put("/billing/profile", eliteManageRateLimit, async (req: AuthedRequest, res: Response) => {
    const parsed = taxProfileSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json(validationErrorBody(parsed.error));
    const { owner } = await config.account(req);
    // Sin cobros no hay nada que facturar: no se piden datos fiscales.
    if (!isBusinessBillingOpen() && !(await latestBusinessSubscription(owner))) return res.status(503).json(BUSINESS_BILLING_CLOSED_BODY);
    await saveTaxProfile(owner, parsed.data);
    res.set("Cache-Control", "no-store");
    res.json(await invoicing(owner));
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
