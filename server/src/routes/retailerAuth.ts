import bcrypt from "bcryptjs";
import { Router } from "express";
import { z } from "zod";
import { validationErrorBody } from "../lib/validationError";
import { prisma } from "../lib/prisma";
import { AuthedRequest, PLAZA_INACTIVE_BODY, requireRole, signAuthToken, STAFF_PLAZA_SUSPENDED_BODY, STORE_INACTIVE_BODY } from "../middleware/auth";
import { loginRateLimit } from "../lib/authRateLimit";
import { DUMMY_PASSWORD_HASH, publicPlaza, PUBLIC_PLAZA_SELECT } from "../lib/plazas";
import { changePasswordSchema, PASSWORD_UNCHANGED, passwordAttemptAllowed, TOO_MANY_PASSWORD_ATTEMPTS } from "../lib/passwords";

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
  if (plaza.status === "SUSPENDED") return res.status(403).json(STAFF_PLAZA_SUSPENDED_BODY);
  if (plaza.status !== "ACTIVE") return res.status(403).json(PLAZA_INACTIVE_BODY);
  if (!store.active) return res.status(403).json(STORE_INACTIVE_BODY);

  const token = signAuthToken(retailer.id, "retailer", store.plazaId, retailer.passwordChangedAt);
  res.json({
    token,
    retailer: { id: retailer.id, name: retailer.name, email: retailer.email, store, mustChangePassword: retailer.mustChangePassword },
    plaza: publicPlaza(plaza),
  });
});

// Changes the retailer's own password; the only route open while a temporary password is in use.
router.post("/password", requireRole("retailer", { allowPasswordChange: true }), async (req: AuthedRequest, res) => {
  if (!passwordAttemptAllowed(`retailer:${req.userId}`)) return res.status(429).json(TOO_MANY_PASSWORD_ATTEMPTS);
  const parsed = changePasswordSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json(validationErrorBody(parsed.error));
  const retailer = await prisma.retailer.findUniqueOrThrow({ where: { id: req.userId } });
  if (!(await bcrypt.compare(parsed.data.currentPassword, retailer.passwordHash))) {
    return res.status(400).json({ error: "La contraseña actual no es correcta.", code: "WRONG_PASSWORD" });
  }
  if (parsed.data.currentPassword === parsed.data.newPassword) return res.status(400).json(PASSWORD_UNCHANGED);
  // Moving passwordChangedAt revokes every earlier token; the caller gets a fresh one.
  const updated = await prisma.retailer.update({
    where: { id: retailer.id },
    data: { passwordHash: await bcrypt.hash(parsed.data.newPassword, 10), mustChangePassword: false, passwordChangedAt: new Date() },
    select: { passwordChangedAt: true },
  });
  res.json({ ok: true, token: signAuthToken(retailer.id, "retailer", req.plazaId as string, updated.passwordChangedAt) });
});

export default router;
