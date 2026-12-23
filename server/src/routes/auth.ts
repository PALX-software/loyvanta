import bcrypt from "bcryptjs";
import { Router } from "express";
import { z } from "zod";
import { validationErrorBody } from "../lib/validationError";
import { prisma } from "../lib/prisma";
import { signAuthToken } from "../middleware/auth";
import { loginRateLimit, registerRateLimit } from "../lib/authRateLimit";

const router = Router();

const registerSchema = z.object({
  name: z.string().min(2),
  email: z.string().email(),
  password: z.string().min(6),
});

function generateMemberCode() {
  const digits = Math.floor(1000 + Math.random() * 9000);
  const suffix = Math.random().toString(36).slice(2, 5).toUpperCase();
  return `EV-${digits}-${suffix}`;
}

router.post("/register", registerRateLimit, async (req, res) => {
  const parsed = registerSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json(validationErrorBody(parsed.error));
  }
  const { name, email, password } = parsed.data;

  const existing = await prisma.user.findUnique({ where: { email } });
  if (existing) {
    return res.status(409).json({ error: "Ese correo ya está registrado." });
  }

  const passwordHash = await bcrypt.hash(password, 10);
  const validUntil = new Date();
  validUntil.setFullYear(validUntil.getFullYear() + 1);

  const user = await prisma.user.create({
    data: {
      name,
      email,
      passwordHash,
      memberCode: generateMemberCode(),
      validUntil,
    },
  });

  const token = signAuthToken(user.id, "user");
  res.status(201).json({ token, user: { id: user.id, name: user.name, email: user.email } });
});

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

router.post("/login", loginRateLimit("member"), async (req, res) => {
  const parsed = loginSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json(validationErrorBody(parsed.error));
  }
  const { email, password } = parsed.data;

  const user = await prisma.user.findUnique({ where: { email } });
  if (!user) return res.status(401).json({ error: "Correo o contraseña incorrectos." });

  const valid = await bcrypt.compare(password, user.passwordHash);
  if (!valid) return res.status(401).json({ error: "Correo o contraseña incorrectos." });

  const token = signAuthToken(user.id, "user");
  res.json({ token, user: { id: user.id, name: user.name, email: user.email } });
});

export default router;
