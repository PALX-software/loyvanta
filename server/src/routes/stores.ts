import { Router } from "express";
import { distanceMeters } from "../lib/geo";
import { prisma } from "../lib/prisma";

const router = Router();

const PUBLIC_STORE_FIELDS = {
  id: true,
  name: true,
  category: true,
  logoUrl: true,
  coverUrl: true,
  location: true,
  tagline: true,
  pointsPerUnit: true,
  latitude: true,
  longitude: true,
} as const;

router.get("/", async (req, res) => {
  const category = typeof req.query.category === "string" ? req.query.category : undefined;
  const lat = req.query.lat ? Number(req.query.lat) : undefined;
  const lng = req.query.lng ? Number(req.query.lng) : undefined;

  // Public directory: only active stores, and only the fields the member apps show
  // (no legal name, tax ID or internal settings).
  const stores = await prisma.store.findMany({
    where: { active: true, ...(category && category !== "Todos" ? { category } : {}) },
    select: PUBLIC_STORE_FIELDS,
    orderBy: { name: "asc" },
  });

  const withDistance = stores.map((s) => ({
    ...s,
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

router.get("/categories", async (_req, res) => {
  const stores = await prisma.store.findMany({
    where: { active: true },
    select: { category: true },
    distinct: ["category"],
  });
  res.json(["Todos", ...stores.map((s) => s.category)]);
});

export default router;
