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

router.post("/login", loginRateLimit("retailer"), async (req, res) => {
  const parsed = loginSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json(validationErrorBody(parsed.error));
  const { email, password } = parsed.data;

  const retailer = await prisma.retailer.findUnique({ where: { email }, include: { store: true } });
  if (!retailer) return res.status(401).json({ error: "Correo o contraseña incorrectos." });

  const valid = await bcrypt.compare(password, retailer.passwordHash);
  if (!valid) return res.status(401).json({ error: "Correo o contraseña incorrectos." });

  const token = signAuthToken(retailer.id, "retailer");
  res.json({
    token,
    retailer: { id: retailer.id, name: retailer.name, email: retailer.email, store: retailer.store },
  });
});

export default router;
