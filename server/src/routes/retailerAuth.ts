import bcrypt from "bcryptjs";
import { Router } from "express";
import { z } from "zod";
import { validationErrorBody } from "../lib/validationError";
import { prisma } from "../lib/prisma";
import { AuthedRequest, PLAZA_INACTIVE_BODY, PLAZA_SUSPENDED_BODY, requireRole, signAuthToken } from "../middleware/auth";
import { loginRateLimit } from "../lib/authRateLimit";
import { DUMMY_PASSWORD_HASH, publicPlaza, PUBLIC_PLAZA_SELECT } from "../lib/plazas";
import { changePasswordSchema, PASSWORD_UNCHANGED } from "../lib/passwords";

const router = Router();

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

// The retailer's plaza comes from its store.
router.post("/login", loginRateLimit("retailer"), async (req, res) => {
  const parsed = loginSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json(validationErrorBody(parsed.error));
  const { email, password } = parsed.data;

  const retailer = await prisma.retailer.findUnique({
    where: { email },
    include: { store: { include: { plaza: { select: { ...PUBLIC_PLAZA_SELECT, status: true } } } } },
  });
  const valid = await bcrypt.compare(password, retailer?.passwordHash ?? DUMMY_PASSWORD_HASH);
  if (!retailer || !valid) return res.status(401).json({ error: "Correo o contraseña incorrectos." });
  const { plaza, ...store } = retailer.store;
  if (plaza.status === "SUSPENDED") return res.status(403).json(PLAZA_SUSPENDED_BODY);
  if (plaza.status !== "ACTIVE") return res.status(403).json(PLAZA_INACTIVE_BODY);

  const token = signAuthToken(retailer.id, "retailer", store.plazaId);
  res.json({
    token,
    retailer: { id: retailer.id, name: retailer.name, email: retailer.email, store, mustChangePassword: retailer.mustChangePassword },
    plaza: publicPlaza(plaza),
  });
});

// Changes the retailer's own password; the only route open while a temporary password is in use.
router.post("/password", requireRole("retailer", { allowPasswordChange: true }), async (req: AuthedRequest, res) => {
  const parsed = changePasswordSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json(validationErrorBody(parsed.error));
  const retailer = await prisma.retailer.findUniqueOrThrow({ where: { id: req.userId } });
  if (!(await bcrypt.compare(parsed.data.currentPassword, retailer.passwordHash))) {
    return res.status(400).json({ error: "La contraseña actual no es correcta.", code: "WRONG_PASSWORD" });
  }
  if (parsed.data.currentPassword === parsed.data.newPassword) return res.status(400).json(PASSWORD_UNCHANGED);
  await prisma.retailer.update({
    where: { id: retailer.id },
    data: { passwordHash: await bcrypt.hash(parsed.data.newPassword, 10), mustChangePassword: false },
  });
  res.json({ ok: true });
});

export default router;
