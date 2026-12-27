import { Prisma } from "@prisma/client";
import { Router } from "express";
import { z } from "zod";
import { campaignStatus, openCampaign, promotionBody, promotionStatus } from "../lib/campaigns";
import { scoped } from "../lib/tenant";
import { validationErrorBody } from "../lib/validationError";
import { AuthedRequest, requireRole } from "../middleware/auth";

// Campaigns of the plaza the caller's store was invited to, and its answer. Drafts are never shown.
const router = Router();
router.use(requireRole("retailer"));

const NOT_FOUND = { error: "Invitación no encontrada", code: "CAMPAIGN_NOT_FOUND" };

const ownInvitation = (req: AuthedRequest, campaign: Prisma.PlazaCampaignWhereInput = { draft: false }): Prisma.CampaignInvitationWhereInput => ({
  store: { retailer: { id: req.userId as string } },
  campaign,
});

/** Other open campaigns at the same time: members see each promotion in only one of them. */
const overlapping = (c: { id: string; startsAt: Date; endsAt: Date }): Prisma.CampaignInvitationWhereInput => ({
  status: "JOINED",
  campaign: { ...openCampaign(), id: { not: c.id }, startsAt: { lt: c.endsAt }, AND: [{ endsAt: { gt: c.startsAt } }] },
});

type Invitation = Prisma.CampaignInvitationGetPayload<{ include: { campaign: true; promotion: true } }>;

function invitationBody(i: Invitation, now = new Date()) {
  const { campaign: c, promotion } = i;
  const status = campaignStatus(c, now);
  return {
    id: c.id,
    name: c.name,
    description: c.description,
    request: c.request,
    startsAt: c.startsAt,
    endsAt: c.endsAt,
    respondBy: c.respondBy,
    status,
    answer: i.status,
    reminded: i.status === "INVITED" && i.remindedAt !== null,
    // Joining stays open until the campaign ends. Once it starts, a store that joined is committed
    // and can only replace a promotion that is already over.
    canAnswer: status === "SCHEDULED" || (status === "ACTIVE" && (!promotion || promotionStatus(promotion, now) === "ENDED")),
    promotion: promotion && { id: promotion.id, title: promotion.title, status: promotionStatus(promotion, now) },
  };
}

router.get("/", async (req: AuthedRequest, res) => {
  const rows = await scoped(req).campaignInvitation.findMany({
    where: ownInvitation(req),
    include: { campaign: true, promotion: true },
    orderBy: [{ campaign: { startsAt: "desc" } }, { campaignId: "asc" }],
    take: 50,
  });
  res.json(rows.map((i) => invitationBody(i)));
});

router.get("/:id", async (req: AuthedRequest, res) => {
  const db = scoped(req);
  const invitation = await db.campaignInvitation.findFirst({
    where: { campaignId: req.params.id, ...ownInvitation(req) },
    include: { campaign: true, promotion: true },
  });
  if (!invitation) return res.status(404).json(NOT_FOUND);
  const [invited, joined, promotions] = await Promise.all([
    db.campaignInvitation.count({ where: { campaignId: req.params.id } }),
    db.campaignInvitation.count({ where: { campaignId: req.params.id, status: "JOINED" } }),
    // What this store can join with, or could after resuming it. `busyWith`: the campaign that already has it.
    db.promotion.findMany({
      where: {
        retailerId: req.userId, draft: false, endedAt: null,
        startsAt: { lt: invitation.campaign.endsAt },
        AND: [{ expiresAt: { gt: new Date() } }, { expiresAt: { gt: invitation.campaign.startsAt } }],
      },
      include: { invitations: { where: overlapping(invitation.campaign), select: { campaign: { select: { name: true } } }, take: 1 } },
      orderBy: [{ createdAt: "desc" }, { id: "asc" }],
    }),
  ]);
  res.json({
    ...invitationBody(invitation),
    invited,
    joined,
    promotions: promotions.map((p) => ({ ...promotionBody(p), busyWith: p.invitations[0]?.campaign.name ?? null })),
  });
});

const answerSchema = z.discriminatedUnion("participate", [
  z.object({ participate: z.literal(true), promotionId: z.string().min(1).max(64) }).strict(),
  z.object({ participate: z.literal(false) }).strict(),
]);

router.post("/:id/answer", async (req: AuthedRequest, res) => {
  const parsed = answerSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json(validationErrorBody(parsed.error));
  const answer = parsed.data;
  const refuse = (error: string) => ({ status: 409, body: { error, code: "CAMPAIGN_ANSWER" } });

  const result = await scoped(req).$transaction(async (tx) => {
    const now = new Date();
    const invitation = await tx.campaignInvitation.findFirst({
      where: { campaignId: req.params.id, ...ownInvitation(req) },
      include: { campaign: true },
    });
    if (!invitation) return { status: 404, body: NOT_FOUND };
    const { campaign } = invitation;

    if (answer.participate) {
      const mine = { id: answer.promotionId, retailerId: req.userId as string };
      // Lock it, so it cannot be edited out of the campaign's dates meanwhile.
      await tx.promotion.updateMany({ where: mine, data: { claimed: { increment: 0 } } });
      const promotion = await tx.promotion.findFirst({ where: mine });
      if (!promotion || promotion.draft) return { status: 404, body: { error: "Elige una de tus promociones publicadas.", code: "PROMOTION_NOT_FOUND" } };
      const state = promotionStatus(promotion, now);
      if (state === "PAUSED") return refuse("Esa promoción está pausada. Reactívala para participar con ella.");
      if (state === "ENDED") return refuse("Esa promoción ya terminó. Elige otra.");
      if (state === "SOLD_OUT") return refuse("Esa promoción ya no tiene cupones. Sube su límite o elige otra.");
      if (promotion.startsAt >= campaign.endsAt || promotion.expiresAt <= campaign.startsAt) {
        return refuse("Las fechas de esa promoción no coinciden con las de la campaña.");
      }
      const other = await tx.campaignInvitation.findFirst({
        where: { promotionId: promotion.id, ...overlapping(campaign) },
        select: { campaign: { select: { name: true } } },
      });
      if (other) return refuse(`Esa promoción ya participa en «${other.campaign.name}» en esas fechas. Elige otra.`);
    }
    // Decided on the row itself: the plaza may be ending the campaign at this moment.
    const { count } = await tx.campaignInvitation.updateMany({
      where: {
        campaignId: campaign.id,
        storeId: invitation.storeId,
        promotionId: invitation.promotionId,
        OR: [
          { status: { not: "JOINED" }, campaign: openCampaign(now) },
          { campaign: { ...openCampaign(now), startsAt: { gt: now } } },
          ...(answer.participate
            ? [{ campaign: openCampaign(now), promotion: { OR: [{ endedAt: { not: null } }, { expiresAt: { lte: now } }] } }]
            : []),
        ],
      },
      data: answer.participate
        ? {
            status: "JOINED",
            promotionId: answer.promotionId,
            respondedAt: now,
            // Once it is on, only an ended promotion is replaced: what it achieved stays in the results.
            ...(invitation.promotionId && campaign.startsAt <= now && { previousPromotionIds: { push: invitation.promotionId } }),
          }
        : { status: "DECLINED", promotionId: null, respondedAt: now },
    });
    if (!count) {
      return refuse(
        campaignStatus(campaign, now) === "ACTIVE"
          ? "La campaña de la plaza ya empezó: tu participación ya no se puede cambiar."
          : "Esta campaña de la plaza ya terminó."
      );
    }
    const updated = await tx.campaignInvitation.findFirstOrThrow({
      where: { campaignId: campaign.id, storeId: invitation.storeId },
      include: { campaign: true, promotion: true },
    });
    return { status: 200, body: invitationBody(updated) };
  });
  res.status(result.status).json(result.body);
});

export default router;
