import { Response, Router } from "express";
import { distanceMeters } from "../lib/geo";
import { perkList } from "../lib/perks";
import { prisma } from "../lib/prisma";
import { SLUG_RE } from "../lib/plazas";
import { AuthedRequest, optionalAuth } from "../middleware/auth";
import { tenantDb } from "../lib/tenant";

const router = Router();
router.use(optionalAuth);

// Directory of one plaza: the caller's (from a plaza token) or, without session, the ACTIVE
// plaza named by ?plaza=slug. Answers 400 itself and returns null when there is none.
async function directoryPlaza(req: AuthedRequest, res: Response): Promise<string | null> {
  if (req.plazaId) return req.plazaId;
  const slug = typeof req.query.plaza === "string" ? req.query.plaza : "";
  const plaza = SLUG_RE.test(slug)
    ? await prisma.plaza.findFirst({ where: { slug, status: "ACTIVE" }, select: { id: true } })
    : null;
  if (!plaza) {
    res.status(400).json({ error: "Elige una plaza disponible.", code: "PLAZA_REQUIRED" });
    return null;
  }
  return plaza.id;
}

const PUBLIC_STORE_FIELDS = {
  id: true,
  name: true,
  category: true,
  logoUrl: true,
  coverUrl: true,
  location: true,
  tagline: true,
  perks: true,
  pointsPerUnit: true,
  latitude: true,
  longitude: true,
} as const;

router.get("/", async (req: AuthedRequest, res) => {
  const plazaId = await directoryPlaza(req, res);
  if (!plazaId) return;
  const category = typeof req.query.category === "string" ? req.query.category : undefined;
  const lat = req.query.lat ? Number(req.query.lat) : undefined;
  const lng = req.query.lng ? Number(req.query.lng) : undefined;

  // Public directory: only active stores, and only the fields the member apps show
  // (no legal name, tax ID or internal settings).
  const stores = await tenantDb(plazaId).store.findMany({
    where: { active: true, ...(category && category !== "Todos" ? { category } : {}) },
    select: PUBLIC_STORE_FIELDS,
    orderBy: { name: "asc" },
  });

  const withDistance = stores.map((s) => ({
    ...s,
    perks: perkList(s.perks),
    distanceMeters:
      lat !== undefined && lng !== undefined && s.latitude !== null && s.longitude !== null
        ? Math.round(distanceMeters(lat, lng, s.latitude as number, s.longitude as number))
        : null,
  }));

  if (lat !== undefined && lng !== undefined) {
    withDistance.sort((a, b) => (a.distanceMeters ?? Infinity) - (b.distanceMeters ?? Infinity));
  }

  res.json(withDistance);
});

router.get("/categories", async (req: AuthedRequest, res) => {
  const plazaId = await directoryPlaza(req, res);
  if (!plazaId) return;
  const stores = await tenantDb(plazaId).store.findMany({
    where: { active: true },
    select: { category: true },
    distinct: ["category"],
  });
  res.json(["Todos", ...stores.map((s) => s.category)]);
});

export default router;
