import bcrypt from "bcryptjs";
import { Router } from "express";
import { z } from "zod";
import { validationErrorBody } from "../lib/validationError";
import { prisma } from "../lib/prisma";
import { signAuthToken } from "../middleware/auth";
import { loginRateLimit } from "../lib/authRateLimit";

const router = Router();

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

router.post("/login", loginRateLimit("admin"), async (req, res) => {
  const parsed = loginSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json(validationErrorBody(parsed.error));
  const { email, password } = parsed.data;

  const admin = await prisma.admin.findUnique({ where: { email } });
  if (!admin) return res.status(401).json({ error: "Correo o contraseña incorrectos." });

  const valid = await bcrypt.compare(password, admin.passwordHash);
  if (!valid) return res.status(401).json({ error: "Correo o contraseña incorrectos." });

  const token = signAuthToken(admin.id, "admin");
  res.json({ token, admin: { id: admin.id, name: admin.name, email: admin.email } });
});

export default router;
