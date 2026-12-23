import { Router } from "express";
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

export default router;
