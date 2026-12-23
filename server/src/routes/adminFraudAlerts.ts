import { Router } from "express";
import { z } from "zod";
import { validationErrorBody } from "../lib/validationError";
import { prisma } from "../lib/prisma";
import { AuthedRequest, requireRole } from "../middleware/auth";

// Suspicious purchase activity (daily limits reached, bursts, large tickets) for review.
// Loyvanta runs one plaza per deployment and stores carry no plaza id, so, like the other
// /admin routes (stores, metrics, promotions), an admin sees every alert of the deployment.
const router = Router();
router.use(requireRole("admin"));

const listSchema = z.object({
  status: z.enum(["open", "reviewed", "all"]).default("open"),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});

router.get("/", async (req, res) => {
  const parsed = listSchema.safeParse(req.query);
  if (!parsed.success) return res.status(400).json(validationErrorBody(parsed.error));
  const { status, page, pageSize } = parsed.data;
  const where = status === "all" ? {} : { reviewedAt: status === "open" ? null : { not: null } };

  const [total, open, rows] = await Promise.all([
    prisma.fraudAlert.count({ where }),
    prisma.fraudAlert.count({ where: { reviewedAt: null } }),
    prisma.fraudAlert.findMany({
      where,
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      skip: (page - 1) * pageSize,
      take: pageSize,
      include: {
        store: { select: { id: true, name: true } },
        // The member code identifies the account for the investigation; no name or e-mail.
        user: { select: { id: true, memberCode: true } },
        // Review history (admins only see admins' e-mails; no member data).
        reviewedBy: { select: { id: true, email: true } },
        events: {
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
          take: 5,
          select: { action: true, createdAt: true, admin: { select: { id: true, email: true } } },
        },
      },
    }),
  ]);

  res.json({
    page,
    pageSize,
    total,
    open,
    items: rows.map((a) => ({
      id: a.id,
      kind: a.kind,
      detail: a.detail,
      createdAt: a.createdAt,
      reviewedAt: a.reviewedAt,
      reviewedBy: a.reviewedBy,
      history: a.events.map((e) => ({ action: e.action, at: e.createdAt, admin: e.admin })),
      store: a.store,
      member: { id: a.user.id, memberCode: a.user.memberCode },
    })),
  });
});

const reviewSchema = z.object({ reviewed: z.boolean() });

router.patch("/:id", async (req: AuthedRequest, res) => {
  const parsed = reviewSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json(validationErrorBody(parsed.error));

  // Marking an already reviewed alert keeps its original review time and reviewer, and
  // reopening an open one does nothing. Every real change leaves a FraudAlertEvent, so a
  // reopening never erases who reviewed the alert before.
  const reviewed = parsed.data.reviewed;
  const adminId = req.userId as string;
  await prisma.$transaction(async (tx) => {
    const changed = await tx.fraudAlert.updateMany({
      where: { id: req.params.id, reviewedAt: reviewed ? null : { not: null } },
      data: reviewed ? { reviewedAt: new Date(), reviewedById: adminId } : { reviewedAt: null, reviewedById: null },
    });
    if (changed.count) {
      await tx.fraudAlertEvent.create({ data: { alertId: req.params.id, action: reviewed ? "REVIEWED" : "REOPENED", adminId } });
    }
  });
  const alert = await prisma.fraudAlert.findUnique({
    where: { id: req.params.id },
    select: { id: true, kind: true, reviewedAt: true },
  });
  if (!alert) return res.status(404).json({ error: "Alerta no encontrada" });
  res.json(alert);
});

export default router;
