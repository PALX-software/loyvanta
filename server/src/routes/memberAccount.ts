import bcrypt from "bcryptjs";
import { Router } from "express";
import { z } from "zod";
import { accountCloseRateLimit } from "../lib/authRateLimit";
import { closeMemberAccount, OpenSubscriptionError } from "../lib/memberAccount";
import { plazaOf, scoped } from "../lib/tenant";
import { validationErrorBody } from "../lib/validationError";
import { AuthedRequest, requireRole } from "../middleware/auth";

const router = Router();
router.use(requireRole("user"));

const closeSchema = z.object({ password: z.string().min(1).max(200) }).strict();

// DELETE /member/account: the member closes their own account. The password is asked again, so a
// phone left unlocked is not enough. A wrong one answers 400, not 401: the session is still valid.
router.delete("/", accountCloseRateLimit, async (req: AuthedRequest, res) => {
  const parsed = closeSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json(validationErrorBody(parsed.error));
  const userId = req.userId as string;
  const user = await scoped(req).user.findUniqueOrThrow({ where: { id: userId }, select: { passwordHash: true } });
  if (!(await bcrypt.compare(parsed.data.password, user.passwordHash))) {
    return res.status(400).json({ error: "La contraseña no es correcta.", code: "WRONG_PASSWORD" });
  }
  try {
    await closeMemberAccount(plazaOf(req), userId);
  } catch (err) {
    if (!(err instanceof OpenSubscriptionError)) throw err;
    return res.status(409).json({
      error: "Tienes una suscripción anterior sin cerrar. Escribe a hola@loyvanta.com.mx para cancelarla y eliminar tu cuenta.",
      code: "OPEN_SUBSCRIPTION",
    });
  }
  res.json({ ok: true });
});

export default router;
