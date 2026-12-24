import { Router } from "express";
import { memberNoticeUrl, memberNoticeVersion } from "../lib/memberNotice";
import { prisma } from "../lib/prisma";
import { publicPlaza, PUBLIC_PLAZA_SELECT } from "../lib/plazas";

// Plazas a member can choose when signing up or in. Only ACTIVE plazas, only public fields.
const router = Router();

router.get("/plazas", async (_req, res) => {
  const plazas = await prisma.plaza.findMany({
    where: { status: "ACTIVE" },
    select: PUBLIC_PLAZA_SELECT,
    orderBy: [{ name: "asc" }, { slug: "asc" }],
    take: 500,
  });
  res.json(plazas.map(publicPlaza));
});

// Privacy notice for members in force, or null while none is published: the web keeps its sign-up
// closed and the app signs up without it.
router.get("/member-notice", (_req, res) => {
  const version = memberNoticeVersion();
  res.set("Cache-Control", "no-store").json({ version, url: version && memberNoticeUrl() });
});

export default router;
