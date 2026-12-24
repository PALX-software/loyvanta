import crypto from "crypto";
import { NextFunction, Request, Response, Router } from "express";
import { isMailConfigured } from "../lib/mail";
import { sendRenewalNotices } from "../lib/renewalNotices";

// Tareas programadas. Las llama un programador externo (Cloud Scheduler) con JOBS_SECRET; sin
// ese secreto configurado no existen.
const router = Router();
const digest = (value: string) => crypto.createHash("sha256").update(value).digest();

router.use((req: Request, res: Response, next: NextFunction) => {
  const secret = process.env.JOBS_SECRET;
  if (!secret || secret.length < 32) return res.status(404).json({ error: "No encontrado" });
  const given = /^Bearer (.+)$/.exec(req.headers.authorization ?? "")?.[1] ?? "";
  if (!crypto.timingSafeEqual(digest(given), digest(secret))) return res.status(401).json({ error: "No autorizado" });
  next();
});

router.post("/renewal-notices", async (_req, res) => {
  if (!isMailConfigured()) return res.status(503).json({ error: "El correo no está configurado" });
  const result = await sendRenewalNotices();
  // Con un fallo se responde 500 para que el programador lo reintente y avise.
  res.status(result.failed ? 500 : 200).json(result);
});

export default router;
