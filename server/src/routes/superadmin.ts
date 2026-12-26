import { NextFunction, Response, Router } from "express";
import { z } from "zod";
import { stopRenewals, syncBusinessSubscription } from "../lib/businessBilling";
import { checkPayments, platformPayments, recordInvoice, RFC } from "../lib/businessInvoicing";
import { isMailConfigured } from "../lib/mail";
import { sendRenewalNotices, upcomingRenewals } from "../lib/renewalNotices";
import { isMercadoPagoConfigured } from "../lib/mercadopago";
import { validationErrorBody } from "../lib/validationError";
import { OPEN_ACCOUNT } from "../lib/memberAccount";
import { prisma } from "../lib/prisma";
import { slugSchema, PLAZA_STATUSES } from "../lib/plazas";
import { writeAudit } from "../lib/audit";
import {
  createPlaza,
  createPlazaAdmin,
  createStoreWithRetailer,
  PlatformConflictError,
  resetAdminPassword,
  resetRetailerPassword,
} from "../lib/platform";
import { requireSuperAdmin, SuperAdminRequest } from "../middleware/superadmin";

// Platform superadmin: plazas, plaza admins and stores with their retailer account.
// It never sees members' personal data (only counts), never reads leads, and cannot move
// points or redeem. Every action names its plaza in the path, checks that it exists and writes
// SuperAdminAuditLog in the same transaction. For invoicing it also sees the tax data that each
// store or plaza gave for its own invoices.
const router = Router();
router.use(requireSuperAdmin);
router.use((_req, res, next) => {
  res.set("Cache-Control", "no-store");
  next();
});

const NOT_FOUND = { error: "Plaza no encontrada" };
const CONFLICT = (err: PlatformConflictError) => ({ error: err.message, code: "CONFLICT" });

const PLAZA_SUMMARY = {
  id: true, slug: true, name: true, city: true, status: true, createdAt: true,
  _count: { select: { stores: true, users: { where: OPEN_ACCOUNT }, admins: true } },
} as const;

function summary(p: { id: string; slug: string; name: string; city: string | null; status: string; createdAt: Date; _count: { stores: number; users: number; admins: number } }) {
  return {
    id: p.id, slug: p.slug, name: p.name, city: p.city, status: p.status, createdAt: p.createdAt,
    counts: { stores: p._count.stores, members: p._count.users, admins: p._count.admins },
  };
}

/** Loads :plazaId into res.locals.plaza, or answers 404. */
async function plazaParam(req: SuperAdminRequest, res: Response, next: NextFunction) {
  const plaza = await prisma.plaza.findUnique({ where: { id: req.params.plazaId }, select: { id: true, status: true } });
  if (!plaza) return res.status(404).json(NOT_FOUND);
  res.locals.plaza = plaza;
  next();
}

router.get("/plazas", async (_req, res) => {
  const plazas = await prisma.plaza.findMany({ select: PLAZA_SUMMARY, orderBy: [{ name: "asc" }, { slug: "asc" }] });
  res.json(plazas.map(summary));
});

const createPlazaSchema = z.object({
  slug: slugSchema,
  name: z.string().trim().min(2).max(120),
  city: z.string().trim().max(120).optional(),
  status: z.enum(["DRAFT", "ACTIVE"]).default("ACTIVE"),
}).strict();

router.post("/plazas", async (req: SuperAdminRequest, res) => {
  const parsed = createPlazaSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json(validationErrorBody(parsed.error));
  try {
    const plaza = await prisma.$transaction(async (tx) => {
      const created = await createPlaza(tx, parsed.data);
      await writeAudit(tx, { superAdminId: req.superAdminId as string, action: "PLAZA_CREATE", ip: req.ip, plazaId: created.id, targetType: "Plaza", targetId: created.id });
      return created;
    });
    res.status(201).json(plaza);
  } catch (err) {
    if (err instanceof PlatformConflictError) return res.status(409).json(CONFLICT(err));
    throw err;
  }
});

router.get("/plazas/:plazaId", plazaParam, async (req: SuperAdminRequest, res) => {
  const plazaId = req.params.plazaId;
  const [plaza, admins, stores] = await Promise.all([
    prisma.plaza.findUniqueOrThrow({ where: { id: plazaId }, select: PLAZA_SUMMARY }),
    prisma.admin.findMany({
      where: { plazaId },
      select: { id: true, name: true, email: true, mustChangePassword: true, createdAt: true },
      orderBy: { createdAt: "asc" },
    }),
    prisma.store.findMany({
      where: { plazaId },
      select: {
        id: true, name: true, category: true, location: true, active: true, createdAt: true,
        retailer: { select: { id: true, name: true, email: true, mustChangePassword: true } },
      },
      orderBy: { name: "asc" },
    }),
  ]);
  res.json({ ...summary(plaza), admins, stores });
});

const updatePlazaSchema = z.object({
  name: z.string().trim().min(2).max(120).optional(),
  city: z.string().trim().max(120).optional(),
  status: z.enum(PLAZA_STATUSES).optional(),
}).strict();

router.patch("/plazas/:plazaId", plazaParam, async (req: SuperAdminRequest, res) => {
  const parsed = updatePlazaSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json(validationErrorBody(parsed.error));
  const plazaId = req.params.plazaId;
  const { status, ...profile } = parsed.data;
  const previous = res.locals.plaza as { status: string };
  const plaza = await prisma.$transaction(async (tx) => {
    const updated = await tx.plaza.update({ where: { id: plazaId }, data: parsed.data, select: PLAZA_SUMMARY });
    const audit = { superAdminId: req.superAdminId as string, ip: req.ip, plazaId, targetType: "Plaza", targetId: plazaId };
    if (Object.keys(profile).length) await writeAudit(tx, { ...audit, action: "PLAZA_UPDATE" });
    if (status && status !== previous.status) {
      // Con la plaza cerrada nadie pudo entrar a conservar su cuenta: el aviso de eliminación empieza de nuevo.
      if (status === "ACTIVE") await tx.user.updateMany({ where: { plazaId, inactivityNoticeAt: { not: null } }, data: { inactivityNoticeAt: null } });
      await writeAudit(tx, { ...audit, action: status === "SUSPENDED" ? "PLAZA_SUSPEND" : status === "ACTIVE" ? "PLAZA_ACTIVATE" : "PLAZA_UPDATE" });
    }
    return updated;
  });
  // En borrador solo entra la administración: los locatarios no podrían cancelar lo suyo.
  const renewalsNotStopped = status === "SUSPENDED" ? await stopRenewals({ plazaId })
    : status === "DRAFT" ? await stopRenewals({ plazaId, storeId: { not: null } }) : 0;
  res.json({ ...summary(plaza), renewalsNotStopped });
});

const accountSchema = z.object({ name: z.string().trim().min(2).max(120), email: z.string().trim().email().max(254) });

router.post("/plazas/:plazaId/admins", plazaParam, async (req: SuperAdminRequest, res) => {
  const parsed = accountSchema.strict().safeParse(req.body);
  if (!parsed.success) return res.status(400).json(validationErrorBody(parsed.error));
  const plazaId = req.params.plazaId;
  try {
    const result = await prisma.$transaction(async (tx) => {
      const created = await createPlazaAdmin(tx, plazaId, parsed.data);
      await writeAudit(tx, { superAdminId: req.superAdminId as string, action: "ADMIN_CREATE", ip: req.ip, plazaId, targetType: "Admin", targetId: created.admin.id });
      return created;
    });
    // The temporary password is shown once and never stored in clear.
    res.status(201).json(result);
  } catch (err) {
    if (err instanceof PlatformConflictError) return res.status(409).json(CONFLICT(err));
    throw err;
  }
});

const createStoreSchema = z.object({
  name: z.string().trim().min(2).max(120),
  category: z.string().trim().min(2).max(60),
  location: z.string().trim().max(120).optional(),
  retailer: accountSchema.strict(),
}).strict();

router.post("/plazas/:plazaId/stores", plazaParam, async (req: SuperAdminRequest, res) => {
  const parsed = createStoreSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json(validationErrorBody(parsed.error));
  const plazaId = req.params.plazaId;
  try {
    const result = await prisma.$transaction(async (tx) => {
      const created = await createStoreWithRetailer(tx, plazaId, parsed.data);
      await writeAudit(tx, { superAdminId: req.superAdminId as string, action: "STORE_CREATE", ip: req.ip, plazaId, targetType: "Store", targetId: created.store.id });
      return created;
    });
    res.status(201).json(result);
  } catch (err) {
    if (err instanceof PlatformConflictError) return res.status(409).json(CONFLICT(err));
    throw err;
  }
});

// New temporary password (shown once): forces a change on the next sign-in and revokes every
// open session of that account. Only an account of the plaza in the path.
router.post("/plazas/:plazaId/admins/:adminId/temporary-password", plazaParam, async (req: SuperAdminRequest, res) => {
  const { plazaId, adminId } = req.params;
  const result = await prisma.$transaction(async (tx) => {
    const reset = await resetAdminPassword(tx, plazaId, adminId);
    if (!reset) return null;
    await writeAudit(tx, { superAdminId: req.superAdminId as string, action: "ADMIN_PASSWORD_RESET", ip: req.ip, plazaId, targetType: "Admin", targetId: adminId });
    return reset;
  });
  if (!result) return res.status(404).json({ error: "Cuenta de administración no encontrada" });
  res.json(result);
});

router.post("/plazas/:plazaId/stores/:storeId/temporary-password", plazaParam, async (req: SuperAdminRequest, res) => {
  const { plazaId, storeId } = req.params;
  const result = await prisma.$transaction(async (tx) => {
    const reset = await resetRetailerPassword(tx, plazaId, storeId);
    if (!reset) return null;
    await writeAudit(tx, { superAdminId: req.superAdminId as string, action: "RETAILER_PASSWORD_RESET", ip: req.ip, plazaId, targetType: "Retailer", targetId: reset.retailer.id });
    return reset;
  });
  if (!result) return res.status(404).json({ error: "Locatario no encontrado" });
  res.json(result);
});

const storeStatusSchema = z.object({ active: z.boolean() }).strict();

router.patch("/plazas/:plazaId/stores/:storeId", plazaParam, async (req: SuperAdminRequest, res) => {
  const parsed = storeStatusSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json(validationErrorBody(parsed.error));
  const { plazaId, storeId } = req.params;
  const store = await prisma.$transaction(async (tx) => {
    // Only a store of the plaza in the path.
    const { count } = await tx.store.updateMany({ where: { id: storeId, plazaId }, data: { active: parsed.data.active } });
    if (!count) return null;
    await writeAudit(tx, {
      superAdminId: req.superAdminId as string,
      action: parsed.data.active ? "STORE_ACTIVATE" : "STORE_DEACTIVATE",
      ip: req.ip, plazaId, targetType: "Store", targetId: storeId,
    });
    return tx.store.findUniqueOrThrow({ where: { id: storeId }, select: { id: true, name: true, active: true } });
  });
  if (!store) return res.status(404).json({ error: "Locatario no encontrado" });
  const renewalsNotStopped = parsed.data.active ? 0 : await stopRenewals({ plazaId, storeId });
  res.json({ ...store, renewalsNotStopped });
});

// ---------- Facturación de Loyvanta Elite ----------

const paymentsQuery = z.object({
  filter: z.enum(["pending", "invoiced", "refunded"]).default("pending"),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
});

router.get("/billing/payments", async (req, res) => {
  const parsed = paymentsQuery.safeParse(req.query);
  if (!parsed.success) return res.status(400).json(validationErrorBody(parsed.error));
  res.json(await platformPayments(parsed.data.filter, parsed.data.page));
});

// Conviene comprobar antes de emitir facturas: un cobro pudo devolverse sin que llegara el aviso.
router.post("/billing/check", async (_req, res) => {
  if (!isMercadoPagoConfigured()) return res.status(503).json({ error: "Mercado Pago no está configurado.", code: "MERCADOPAGO_UNAVAILABLE" });
  res.json(await checkPayments(syncBusinessSubscription));
});

// Avisos de renovación: qué se renueva pronto y si ya se avisó.
router.get("/billing/renewals", async (_req, res) => {
  res.json({ mailReady: isMailConfigured(), renewals: await upcomingRenewals() });
});

// Respaldo manual de la tarea diaria.
router.post("/billing/renewals/notify", async (_req, res) => {
  if (!isMailConfigured()) return res.status(503).json({ error: "El correo de Loyvanta no está configurado.", code: "MAIL_UNAVAILABLE" });
  res.json(await sendRenewalNotices());
});

const folio = z.string().trim().toUpperCase().regex(/^[0-9A-F]{8}(-[0-9A-F]{4}){3}-[0-9A-F]{12}$/, "escribe los 36 caracteres del folio fiscal");
const invoiceSchema = z.object({
  uuid: folio,
  taxId: z.string().trim().toUpperCase().regex(RFC, "escribe un RFC de 12 o 13 caracteres"),
  otherTaxId: z.boolean(),
  previousUuid: folio.nullable(),
  refunded: z.boolean(),
}).strict();

router.post("/billing/payments/:paymentId/invoice", async (req: SuperAdminRequest, res) => {
  const parsed = invoiceSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json(validationErrorBody(parsed.error));
  const targetId = req.params.paymentId;
  const result = await recordInvoice(targetId, parsed.data, (tx, plazaId) =>
    writeAudit(tx, { superAdminId: req.superAdminId as string, action: "INVOICE_RECORD", ip: req.ip, plazaId, targetType: "BusinessPayment", targetId }));
  res.status(result.status).json(result.body);
});

export default router;
