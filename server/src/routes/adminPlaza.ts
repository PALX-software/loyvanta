import { Router } from "express";
import { z } from "zod";
import { validationErrorBody } from "../lib/validationError";
import { imageUrlSchema } from "../lib/imageStorage";
import { requireImageUploads, saveUpload, upload } from "../lib/upload";
import { AuthedRequest, requireRole } from "../middleware/auth";
import { plazaOf, scoped } from "../lib/tenant";

// Profile of the admin's own plaza. The plaza itself (slug, status) is created and suspended
// only by the platform superadmin; the admin edits its profile.
const router = Router();
router.use(requireRole("admin"));

const PROFILE_SELECT = {
  id: true, slug: true, status: true, name: true, legalName: true, taxId: true, address: true, city: true,
  totalStores: true, levels: true, parkingSpots: true, areaM2: true, managerName: true, managerEmail: true,
  managerPhone: true, logoUrl: true, facadeUrl: true, profileStatus: true, createdAt: true, updatedAt: true,
} as const;

router.get("/", async (req: AuthedRequest, res) => {
  const plaza = await scoped(req).plaza.findUniqueOrThrow({ where: { id: plazaOf(req) }, select: PROFILE_SELECT });
  res.json(plaza);
});

const plazaSchema = z.object({
  name: z.string().trim().min(2).max(120).optional(),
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
  logoUrl: imageUrlSchema,
  facadeUrl: imageUrlSchema,
  profileStatus: z.enum(["DRAFT", "COMPLETE"]).optional(),
}).strict();

router.patch("/", async (req: AuthedRequest, res) => {
  const parsed = plazaSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json(validationErrorBody(parsed.error));

  const plaza = await scoped(req).plaza.update({ where: { id: plazaOf(req) }, data: parsed.data, select: PROFILE_SELECT });
  res.json(plaza);
});

router.post("/upload", requireImageUploads, upload.single("file"), saveUpload);

export default router;
