import bcrypt from "bcryptjs";
import { Router } from "express";
import { z } from "zod";
import { validationErrorBody } from "../lib/validationError";
import { prisma } from "../lib/prisma";
import { AuthedRequest, requireRole, signAuthToken, STAFF_PLAZA_SUSPENDED_BODY } from "../middleware/auth";
import { loginRateLimit } from "../lib/authRateLimit";
import { DUMMY_PASSWORD_HASH, publicPlaza, PUBLIC_PLAZA_SELECT } from "../lib/plazas";
import { changePasswordSchema, PASSWORD_UNCHANGED, passwordAttemptAllowed, TOO_MANY_PASSWORD_ATTEMPTS } from "../lib/passwords";

const router = Router();

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

// The admin's plaza comes from the account itself (Admin.plazaId).
router.post("/login", loginRateLimit("admin"), async (req, res) => {
  const parsed = loginSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json(validationErrorBody(parsed.error));
  const { email, password } = parsed.data;

  const admin = await prisma.admin.findUnique({ where: { email }, include: { plaza: { select: { ...PUBLIC_PLAZA_SELECT, status: true } } } });
  const valid = await bcrypt.compare(password, admin?.passwordHash ?? DUMMY_PASSWORD_HASH);
  if (!admin || !valid) return res.status(401).json({ error: "Correo o contraseña incorrectos." });
  if (admin.plaza.status === "SUSPENDED") return res.status(403).json(STAFF_PLAZA_SUSPENDED_BODY);

  const token = signAuthToken(admin.id, "admin", admin.plazaId, admin.passwordChangedAt);
  res.json({
    token,
    admin: { id: admin.id, name: admin.name, email: admin.email, mustChangePassword: admin.mustChangePassword },
    plaza: { ...publicPlaza(admin.plaza), status: admin.plaza.status },
  });
});

// Changes the admin's own password; the only route open while a temporary password is in use.
router.post("/password", requireRole("admin", { allowPasswordChange: true }), async (req: AuthedRequest, res) => {
  if (!passwordAttemptAllowed(`admin:${req.userId}`)) return res.status(429).json(TOO_MANY_PASSWORD_ATTEMPTS);
  const parsed = changePasswordSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json(validationErrorBody(parsed.error));
  const admin = await prisma.admin.findUniqueOrThrow({ where: { id: req.userId } });
  if (!(await bcrypt.compare(parsed.data.currentPassword, admin.passwordHash))) {
    return res.status(400).json({ error: "La contraseña actual no es correcta.", code: "WRONG_PASSWORD" });
  }
  if (parsed.data.currentPassword === parsed.data.newPassword) return res.status(400).json(PASSWORD_UNCHANGED);
  // Moving passwordChangedAt revokes every earlier token; the caller gets a fresh one.
  const updated = await prisma.admin.update({
    where: { id: admin.id },
    data: { passwordHash: await bcrypt.hash(parsed.data.newPassword, 10), mustChangePassword: false, passwordChangedAt: new Date() },
    select: { passwordChangedAt: true },
  });
  res.json({ ok: true, token: signAuthToken(admin.id, "admin", req.plazaId as string, updated.passwordChangedAt) });
});

export default router;
