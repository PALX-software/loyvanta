import { Router } from "express";
import { z } from "zod";
import { validationErrorBody } from "../lib/validationError";
import { AuthedRequest, requireRole } from "../middleware/auth";
import { plazaOf, scoped } from "../lib/tenant";

// Suspicious purchase activity (daily limits reached, bursts, large tickets) for review.
// An admin sees and reviews only the alerts of its own plaza (scoped(req)); the composite
// foreign keys keep the alert's store, member, reviewer and events in that same plaza.
const router = Router();
router.use(requireRole("admin"));

const listSchema = z.object({
  status: z.enum(["open", "reviewed", "all"]).default("open"),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});

router.get("/", async (req: AuthedRequest, res) => {
  const db = scoped(req);
  const parsed = listSchema.safeParse(req.query);
  if (!parsed.success) return res.status(400).json(validationErrorBody(parsed.error));
  const { status, page, pageSize } = parsed.data;
  const where = status === "all" ? {} : { reviewedAt: status === "open" ? null : { not: null } };

  const [total, open, rows] = await Promise.all([
    db.fraudAlert.count({ where }),
    db.fraudAlert.count({ where: { reviewedAt: null } }),
    db.fraudAlert.findMany({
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
  const db = scoped(req);
  const plazaId = plazaOf(req);
  await db.$transaction(async (tx) => {
    const changed = await tx.fraudAlert.updateMany({
      where: { id: req.params.id, reviewedAt: reviewed ? null : { not: null } },
      data: reviewed ? { reviewedAt: new Date(), reviewedById: adminId } : { reviewedAt: null, reviewedById: null },
    });
    if (changed.count) {
      await tx.fraudAlertEvent.create({ data: { plazaId, alertId: req.params.id, action: reviewed ? "REVIEWED" : "REOPENED", adminId } });
    }
  });
  const alert = await db.fraudAlert.findUnique({
    where: { id: req.params.id },
    select: { id: true, kind: true, reviewedAt: true },
  });
  if (!alert) return res.status(404).json({ error: "Alerta no encontrada" });
  res.json(alert);
});

export default router;
