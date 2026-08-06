import { Router } from "express";
import { z } from "zod";
import { prisma } from "../lib/prisma";
import { upload } from "../lib/upload";
import { AuthedRequest, requireRole } from "../middleware/auth";

const router = Router();
router.use(requireRole("admin"));

router.get("/", async (req: AuthedRequest, res) => {
  const plaza = await prisma.plaza.findUnique({ where: { adminId: req.userId } });
  res.json(plaza);
});

const plazaSchema = z.object({
  name: z.string().optional(),
  legalName: z.string().optional(),
  taxId: z.string().optional(),
  address: z.string().optional(),
  city: z.string().optional(),
  totalStores: z.number().int().optional(),
  levels: z.number().int().optional(),
  parkingSpots: z.number().int().optional(),
  areaM2: z.number().int().optional(),
  managerName: z.string().optional(),
  managerEmail: z.string().email().optional().or(z.literal("")),
  managerPhone: z.string().optional(),
  logoUrl: z.string().optional(),
  facadeUrl: z.string().optional(),
  status: z.enum(["DRAFT", "COMPLETE"]).optional(),
});

router.patch("/", async (req: AuthedRequest, res) => {
  const parsed = plazaSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.flatten() });

  const plaza = await prisma.plaza.upsert({
    where: { adminId: req.userId as string },
    create: { adminId: req.userId as string, ...parsed.data },
    update: parsed.data,
  });
  res.json(plaza);
});

router.post("/upload", upload.single("file"), (req, res) => {
  if (!req.file) return res.status(400).json({ error: "No file uploaded" });
  res.json({ url: `/uploads/${req.file.filename}` });
});

export default router;
