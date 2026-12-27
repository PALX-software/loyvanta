import { Prisma } from "@prisma/client";
import { Router } from "express";
import { CampaignResults, campaignResults, campaignSchema, campaignStatus, openCampaign, promotionStatus, sentCampaignSchema, startsTooEarly } from "../lib/campaigns";
import { plazaOf, scoped } from "../lib/tenant";
import { validationErrorBody } from "../lib/validationError";
import { AuthedRequest, requireRole } from "../middleware/auth";

// Campaigns of the plaza: it invites stores and each one joins with a promotion of its own.
const router = Router();
router.use(requireRole("admin"));

const NOT_FOUND = { error: "Campaña no encontrada", code: "CAMPAIGN_NOT_FOUND" };
const conflict = (error: string) => ({ error, code: "CAMPAIGN_STATE" });
const STORES_INVALID = { error: "Solo puedes invitar a locales activos cuyo locatario ya tiene acceso.", code: "STORES_INVALID" };
const START_IN_PAST = { error: "La campaña no puede empezar antes de hoy.", code: "START_IN_PAST" };
const END_IN_PAST = { error: "La campaña debe terminar en una fecha futura.", code: "END_IN_PAST" };
const REMIND_AGAIN_MS = 24 * 60 * 60 * 1000;

type Tx = Parameters<Parameters<ReturnType<typeof scoped>["$transaction"]>[0]>[0];
type Counted = { status: string };

function campaignBody(c: Prisma.PlazaCampaignGetPayload<object>, invitations: Counted[], results: CampaignResults[]) {
  const total = (status: string) => invitations.filter((i) => i.status === status).length;
  return {
    id: c.id,
    name: c.name,
    description: c.description,
    request: c.request,
    startsAt: c.startsAt,
    endsAt: c.endsAt,
    respondBy: c.respondBy,
    endedAt: c.endedAt,
    status: campaignStatus(c),
    invited: invitations.length,
    joined: total("JOINED"),
    pending: total("INVITED"),
    declined: total("DECLINED"),
    obtained: results.reduce((sum, r) => sum + r.obtained, 0),
    used: results.reduce((sum, r) => sum + r.used, 0),
    points: results.reduce((sum, r) => sum + r.points, 0),
  };
}

/** Every id must be an active store of the plaza whose retailer can sign in to answer. */
async function invitable(tx: Tx, storeIds: string[]) {
  return (await tx.store.count({ where: { id: { in: storeIds }, active: true, retailer: { isNot: null } } })) === storeIds.length;
}

router.get("/", async (req: AuthedRequest, res) => {
  const [campaigns, results] = await Promise.all([
    scoped(req).plazaCampaign.findMany({
      include: { invitations: { select: { status: true } } },
      orderBy: [{ startsAt: "desc" }, { id: "asc" }],
      take: 200,
    }),
    campaignResults(plazaOf(req)),
  ]);
  res.json(campaigns.map((c) => campaignBody(c, c.invitations, results.filter((r) => r.campaignId === c.id))));
});

router.post("/", async (req: AuthedRequest, res) => {
  const parsed = campaignSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json(validationErrorBody(parsed.error));
  const { storeIds, startsAt, endsAt, respondBy, ...data } = parsed.data;
  if (startsTooEarly(new Date(startsAt))) return res.status(400).json(START_IN_PAST);
  if (!data.draft && new Date(endsAt) <= new Date()) return res.status(400).json(END_IN_PAST);
  const plazaId = plazaOf(req);
  const campaign = await scoped(req).$transaction(async (tx) => {
    if (!(await invitable(tx, storeIds))) return null;
    const created = await tx.plazaCampaign.create({
      data: { ...data, plazaId, startsAt: new Date(startsAt), endsAt: new Date(endsAt), respondBy: new Date(respondBy) },
    });
    await tx.campaignInvitation.createMany({ data: storeIds.map((storeId) => ({ campaignId: created.id, storeId, plazaId })) });
    return created;
  });
  if (!campaign) return res.status(400).json(STORES_INVALID);
  res.status(201).json(campaignBody(campaign, storeIds.map(() => ({ status: "INVITED" })), []));
});

router.get("/:id", async (req: AuthedRequest, res) => {
  const [campaign, results] = await Promise.all([
    scoped(req).plazaCampaign.findUnique({
      where: { id: req.params.id },
      include: { invitations: { include: { store: { select: { id: true, name: true, category: true } }, promotion: true }, orderBy: { store: { name: "asc" } } } },
    }),
    campaignResults(plazaOf(req), req.params.id),
  ]);
  if (!campaign) return res.status(404).json(NOT_FOUND);
  const remindBefore = Date.now() - REMIND_AGAIN_MS;
  res.json({
    ...campaignBody(campaign, campaign.invitations, results),
    // Stores that can get a reminder now: at most one a day each.
    remindable: campaign.invitations.filter((i) => i.status === "INVITED" && (!i.remindedAt || i.remindedAt.getTime() < remindBefore)).length,
    stores: campaign.invitations.map((i) => {
      const own = results.filter((x) => x.storeId === i.storeId);
      return {
        ...i.store,
        answer: i.status,
        promotion: i.promotion && { title: i.promotion.title, pointsCost: i.promotion.pointsCost, status: promotionStatus(i.promotion) },
        obtained: own.reduce((sum, r) => sum + r.obtained, 0),
        used: own.reduce((sum, r) => sum + r.used, 0),
      };
    }),
  });
});

router.put("/:id", async (req: AuthedRequest, res) => {
  const plazaId = plazaOf(req);
  const db = scoped(req);
  const id = req.params.id;

  const result = await db.$transaction(async (tx) => {
    // Lock the row: sending, editing and ending the same campaign go one at a time.
    await tx.$queryRaw`SELECT 1 FROM "PlazaCampaign" WHERE "id" = ${id} AND "plazaId" = ${plazaId} FOR UPDATE`;
    const current = await tx.plazaCampaign.findUnique({ where: { id } });
    if (!current) return { status: 404, body: NOT_FOUND };

    if (current.draft) {
      const parsed = campaignSchema.safeParse(req.body);
      if (!parsed.success) return { status: 400, body: validationErrorBody(parsed.error) };
      const { storeIds, startsAt, endsAt, respondBy, ...data } = parsed.data;
      if (startsTooEarly(new Date(startsAt), data.draft ? current.startsAt : undefined)) return { status: 400, body: START_IN_PAST };
      if (!data.draft && new Date(endsAt) <= new Date()) return { status: 400, body: END_IN_PAST };
      if (!(await invitable(tx, storeIds))) return { status: 400, body: STORES_INVALID };
      await tx.campaignInvitation.deleteMany({ where: { campaignId: id } });
      await tx.campaignInvitation.createMany({ data: storeIds.map((storeId) => ({ campaignId: id, storeId, plazaId })) });
      await tx.plazaCampaign.update({
        where: { id },
        data: { ...data, startsAt: new Date(startsAt), endsAt: new Date(endsAt), respondBy: new Date(respondBy) },
      });
      return { status: 200, body: { ok: true } };
    }

    if (campaignStatus(current) === "ENDED") return { status: 409, body: conflict("Esta campaña ya terminó.") };
    const parsed = sentCampaignSchema.safeParse(req.body);
    if (!parsed.success) return { status: 400, body: validationErrorBody(parsed.error) };
    const { storeIds = [], respondBy, ...data } = parsed.data;
    if (respondBy && new Date(respondBy) > current.endsAt) {
      return { status: 400, body: { error: "La fecha para responder debe ser antes de que termine la campaña.", code: "VALIDATION_ERROR" } };
    }
    const already = await tx.campaignInvitation.findMany({ where: { campaignId: id }, select: { storeId: true } });
    const added = storeIds.filter((storeId) => !already.some((i) => i.storeId === storeId));
    if (!(await invitable(tx, added))) return { status: 400, body: STORES_INVALID };
    await tx.campaignInvitation.createMany({ data: added.map((storeId) => ({ campaignId: id, storeId, plazaId })) });
    await tx.plazaCampaign.update({ where: { id }, data: { ...data, ...(respondBy && { respondBy: new Date(respondBy) }) } });
    return { status: 200, body: { ok: true } };
  });
  res.status(result.status).json(result.body);
});

// Final. The retailers' promotions go on by themselves: only the plaza's campaign ends.
router.post("/:id/end", async (req: AuthedRequest, res) => {
  const db = scoped(req);
  const { count } = await db.plazaCampaign.updateMany({ where: { id: req.params.id, ...openCampaign() }, data: { endedAt: new Date() } });
  if (!count) {
    const current = await db.plazaCampaign.findUnique({ where: { id: req.params.id }, select: { draft: true } });
    if (!current) return res.status(404).json(NOT_FOUND);
    return res.status(409).json(conflict(current.draft ? "Esta campaña es un borrador. Puedes eliminarlo." : "Esta campaña ya terminó."));
  }
  res.json({ ok: true });
});

// Shown in the portal of each store that has not answered; at most once a day per store.
router.post("/:id/remind", async (req: AuthedRequest, res) => {
  const db = scoped(req);
  const campaign = await db.plazaCampaign.findFirst({ where: { id: req.params.id, draft: false }, select: { id: true } });
  if (!campaign) return res.status(404).json(NOT_FOUND);
  const { count } = await db.campaignInvitation.updateMany({
    where: {
      campaignId: campaign.id,
      campaign: openCampaign(),
      status: "INVITED",
      OR: [{ remindedAt: null }, { remindedAt: { lt: new Date(Date.now() - REMIND_AGAIN_MS) } }],
    },
    data: { remindedAt: new Date() },
  });
  res.json({ reminded: count });
});

router.delete("/:id", async (req: AuthedRequest, res) => {
  const { count } = await scoped(req).plazaCampaign.deleteMany({ where: { id: req.params.id, draft: true } });
  if (!count) return res.status(404).json({ error: "Borrador no encontrado", code: "CAMPAIGN_NOT_FOUND" });
  res.json({ ok: true });
});

export default router;
