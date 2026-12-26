import bcrypt from "bcryptjs";
import { Prisma } from "@prisma/client";
import { randomInt } from "crypto";
import { Router } from "express";
import { z } from "zod";
import { validationErrorBody } from "../lib/validationError";
import { usedNow } from "../lib/memberActivity";
import { memberNoticeVersion } from "../lib/memberNotice";
import { isReservedEmail } from "../lib/memberAccount";
import { prisma } from "../lib/prisma";
import { AuthedRequest, PLAZA_SUSPENDED_BODY, requireAuth, requireRole, signAuthToken } from "../middleware/auth";
import { loginRateLimit, plazaSlugOf, registerRateLimit } from "../lib/authRateLimit";
import { DUMMY_PASSWORD_HASH, publicPlaza, PUBLIC_PLAZA_SELECT, slugSchema } from "../lib/plazas";
import { changePasswordSchema, PASSWORD_UNCHANGED, passwordAttemptAllowed, TOO_MANY_PASSWORD_ATTEMPTS } from "../lib/passwords";
import { plazaOf, scoped } from "../lib/tenant";

const router = Router();

const registerSchema = z.object({
  plazaSlug: slugSchema,
  name: z.string().min(2),
  email: z.string().email().refine((email) => !isReservedEmail(email), "Escribe un correo válido."),
  password: z.string().min(6),
  // Required only once the member privacy notice is published (memberNoticeVersion).
  noticeVersion: z.string().max(20).optional(),
  adult: z.boolean().optional(),
});

const NOTICE_REQUIRED = { error: "Actualiza la app o vuelve a cargar la página para ver el aviso de privacidad vigente.", code: "NOTICE_REQUIRED" };
const ADULT_REQUIRED = { error: "Para registrarte debes tener al menos 18 años.", code: "ADULT_REQUIRED" };

const CODE_LETTERS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
function generateMemberCode() {
  const digits = randomInt(1000, 10000);
  let suffix = "";
  for (let i = 0; i < 3; i++) suffix += CODE_LETTERS[randomInt(CODE_LETTERS.length)];
  return `EV-${digits}-${suffix}`;
}

// The same 401 for an unknown plaza, an unknown e-mail and a wrong password.
const LOGIN_FAILED = { error: "Correo o contraseña incorrectos." };

// Older app versions do not send the plaza: tell them to update instead of a field error.
const PLAZA_REQUIRED = { error: "Actualiza la app para elegir tu plaza.", code: "PLAZA_REQUIRED" };
function missingPlaza(body: unknown) {
  return !body || typeof body !== "object" || (body as { plazaSlug?: unknown }).plazaSlug === undefined;
}

router.post("/register", registerRateLimit, async (req, res) => {
  if (missingPlaza(req.body)) return res.status(400).json(PLAZA_REQUIRED);
  const parsed = registerSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json(validationErrorBody(parsed.error));
  }
  const { plazaSlug, name, email, password, noticeVersion, adult } = parsed.data;
  const notice = memberNoticeVersion();
  if (notice && noticeVersion !== notice) return res.status(400).json(NOTICE_REQUIRED);
  if (notice && !adult) return res.status(400).json(ADULT_REQUIRED);

  // Only plazas listed in GET /public/plazas accept new members.
  const plaza = await prisma.plaza.findFirst({ where: { slug: plazaSlug, status: "ACTIVE" }, select: PUBLIC_PLAZA_SELECT });
  if (!plaza) return res.status(400).json({ error: "Elige una plaza disponible.", code: "PLAZA_NOT_AVAILABLE" });

  const existing = await prisma.user.findUnique({ where: { plazaId_email: { plazaId: plaza.id, email } } });
  if (existing) {
    return res.status(409).json({ error: "Ese correo ya está registrado en esta plaza." });
  }

  const passwordHash = await bcrypt.hash(password, 10);
  const validUntil = new Date();
  validUntil.setFullYear(validUntil.getFullYear() + 1);

  // memberCode is unique across plazas: retry the rare collision with a new code.
  let user;
  for (let attempt = 0; ; attempt++) {
    try {
      user = await prisma.user.create({
        data: {
          plazaId: plaza.id, name, email, passwordHash, memberCode: generateMemberCode(), validUntil,
          ...(notice ? { privacyNoticeVersion: notice, privacyNoticeAt: new Date() } : {}),
        },
      });
      break;
    } catch (err) {
      if (!(err instanceof Prisma.PrismaClientKnownRequestError) || err.code !== "P2002") throw err;
      const target = String((err.meta as { target?: unknown } | undefined)?.target ?? "");
      if (target.includes("email")) return res.status(409).json({ error: "Ese correo ya está registrado en esta plaza." });
      if (attempt >= 4) throw err;
    }
  }

  const token = signAuthToken(user.id, "user", plaza.id, user.passwordChangedAt);
  res.status(201).json({ token, user: { id: user.id, name: user.name, email: user.email }, plaza: publicPlaza(plaza) });
});

const loginSchema = z.object({
  plazaSlug: slugSchema,
  email: z.string().email(),
  password: z.string().min(1),
});

router.post("/login", loginRateLimit("member", { accountPrefix: plazaSlugOf }), async (req, res) => {
  if (missingPlaza(req.body)) return res.status(400).json(PLAZA_REQUIRED);
  const parsed = loginSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json(validationErrorBody(parsed.error));
  }
  const { plazaSlug, email, password } = parsed.data;

  // A suspended plaza says so to anyone (the plaza list is public; accounts stay hidden: the
  // answer does not depend on the e-mail or password). A plaza in preparation is "unknown".
  const found = await prisma.plaza.findUnique({ where: { slug: plazaSlug }, select: { ...PUBLIC_PLAZA_SELECT, status: true } });
  if (found?.status === "SUSPENDED") return res.status(403).json(PLAZA_SUSPENDED_BODY);
  const plaza = found?.status === "ACTIVE" ? found : null;
  const user = plaza
    ? await prisma.user.findUnique({ where: { plazaId_email: { plazaId: plaza.id, email } } })
    : null;
  // Compare against a dummy hash when there is no account, so the answer takes as long.
  const valid = await bcrypt.compare(password, user?.passwordHash ?? DUMMY_PASSWORD_HASH);
  if (!plaza || !user || !valid) return res.status(401).json(LOGIN_FAILED);
  // Entrar conserva la cuenta. Si se cerró mientras tanto, ya no hay cuenta a la que entrar.
  const { count } = await prisma.user.updateMany({ where: { id: user.id, passwordHash: user.passwordHash }, data: usedNow() });
  if (!count) return res.status(401).json(LOGIN_FAILED);

  const token = signAuthToken(user.id, "user", plaza.id, user.passwordChangedAt);
  res.json({ token, user: { id: user.id, name: user.name, email: user.email }, plaza: publicPlaza(plaza) });
});

// Changes the member's own password and closes every other session.
router.post("/password", requireRole("user"), async (req: AuthedRequest, res) => {
  if (!passwordAttemptAllowed(`user:${req.userId}`)) return res.status(429).json(TOO_MANY_PASSWORD_ATTEMPTS);
  const parsed = changePasswordSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json(validationErrorBody(parsed.error));
  const user = await scoped(req).user.findUniqueOrThrow({ where: { id: req.userId } });
  if (!(await bcrypt.compare(parsed.data.currentPassword, user.passwordHash))) {
    return res.status(400).json({ error: "La contraseña actual no es correcta.", code: "WRONG_PASSWORD" });
  }
  if (parsed.data.currentPassword === parsed.data.newPassword) return res.status(400).json(PASSWORD_UNCHANGED);
  const passwordChangedAt = new Date();
  // Only over the password just checked: the account may have been closed, or the password
  // changed from another device, in the meantime.
  const { count } = await scoped(req).user.updateMany({
    where: { id: user.id, passwordHash: user.passwordHash },
    data: { passwordHash: await bcrypt.hash(parsed.data.newPassword, 10), passwordChangedAt },
  });
  if (!count) return res.status(401).json({ error: "Tu sesión terminó. Inicia sesión de nuevo." });
  res.json({ ok: true, token: signAuthToken(user.id, "user", plazaOf(req), passwordChangedAt) });
});

// The caller's plaza (any plaza role), for the portals' header.
router.get("/plaza", requireAuth, async (req: AuthedRequest, res) => {
  const plaza = await prisma.plaza.findUniqueOrThrow({ where: { id: plazaOf(req) }, select: PUBLIC_PLAZA_SELECT });
  res.json(publicPlaza(plaza));
});

export default router;
