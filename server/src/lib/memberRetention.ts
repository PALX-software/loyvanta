import { Prisma } from "@prisma/client";
import { isMailConfigured, longDate, mailBody, sendMail } from "./mail";
import { closeMemberAccount, OPEN_ACCOUNT, OpenSubscriptionError } from "./memberAccount";
import { prisma } from "./prisma";

// Plazos de conservación del aviso de privacidad para socios (docs/legal/02_AVISO_PRIVACIDAD.md).
// Los aplica una tarea diaria (POST /jobs/member-retention), apagada mientras MEMBER_RETENTION no sea "on".

const DAY_MS = 24 * 60 * 60 * 1000;
export const INACTIVE_MONTHS = 24;
/** Días entre el aviso por correo y la eliminación: basta con entrar a la cuenta para conservarla. */
export const INACTIVITY_NOTICE_DAYS = 30;
export const ASSISTANT_MONTHS = 12;
/** Cloud Run corta la petición a los 60 s. */
const BUDGET_MS = 25_000;
const BATCH = 500;

export const isRetentionOn = (env: NodeJS.ProcessEnv = process.env) => env.MEMBER_RETENTION === "on";

function monthsBefore(date: Date, months: number) {
  const day = date.getUTCDate();
  const result = new Date(date);
  result.setUTCDate(1);
  result.setUTCMonth(result.getUTCMonth() - months);
  const lastDay = new Date(Date.UTC(result.getUTCFullYear(), result.getUTCMonth() + 1, 0)).getUTCDate();
  result.setUTCDate(Math.min(day, lastDay));
  return result;
}

function inactivityMail(name: string, plaza: string, slug: string, deletesAt: Date) {
  return {
    subject: `Tu cuenta de ${plaza} en Loyvanta se eliminará el ${longDate(deletesAt)}`,
    ...mailBody(
      [
        `Hola, ${name}: hace más de ${INACTIVE_MONTHS} meses que no usas tu cuenta de socio de ${plaza}.`,
        `Para conservarla, entra antes del ${longDate(deletesAt)}. Si no, la eliminaremos junto con tus puntos y cupones, y no se podrá recuperar.`,
        "Si ya no la quieres, no tienes que hacer nada.",
      ],
      { label: "Entrar a mi cuenta", url: `${process.env.CLIENT_URL || "http://localhost:3000"}/miembro?plaza=${slug}` }
    ),
  };
}

/**
 * Borra las preguntas al Asistente de los socios con más de 12 meses, avisa a quien lleva 24 meses
 * sin usar su cuenta y, 30 días después de avisar, la elimina. Se puede repetir sin riesgo.
 * Las plazas que no están activas se saltan: sus socios no pueden entrar para conservar la cuenta.
 */
export async function applyMemberRetention(now = new Date(), budgetMs = BUDGET_MS) {
  if (!isMailConfigured()) throw new Error("El correo no está configurado");
  const deadline = Date.now() + budgetMs;
  const result = { questions: 0, closed: 0, noticed: 0, needSupport: 0, failed: 0, remaining: false };

  result.questions = (
    await prisma.assistantRun.deleteMany({ where: { role: "user", createdAt: { lt: monthsBefore(now, ASSISTANT_MONTHS) } } })
  ).count;

  const unused = {
    ...OPEN_ACCOUNT,
    plaza: { status: "ACTIVE" },
    lastActiveAt: { lt: monthsBefore(now, INACTIVE_MONTHS) },
  } satisfies Prisma.UserWhereInput;
  const noticed = { ...unused, inactivityNoticeAt: { lte: new Date(now.getTime() - INACTIVITY_NOTICE_DAYS * DAY_MS) } } satisfies Prisma.UserWhereInput;
  const page = { orderBy: [{ lastActiveAt: "asc" }, { id: "asc" }], take: BATCH } satisfies Prisma.UserFindManyArgs;

  /** Aplica `task` a cada cuenta mientras haya tiempo. */
  async function each<T extends { id: string }>(rows: T[], task: (row: T) => Promise<void>) {
    if (rows.length === BATCH) result.remaining = true;
    for (const row of rows) {
      if (Date.now() >= deadline) {
        result.remaining = true;
        return;
      }
      try {
        await task(row);
      } catch (err) {
        if (err instanceof OpenSubscriptionError) {
          result.needSupport += 1;
          console.error("[conservacion] Cuenta sin uso con un cobro anterior sin cerrar", { user: row.id });
          continue;
        }
        // Sin el error: el del servidor SMTP puede incluir la dirección.
        result.failed += 1;
        console.error("[conservacion] No se pudo avisar o eliminar una cuenta sin uso", { user: row.id });
      }
    }
  }

  await each(await prisma.user.findMany({ where: noticed, select: { id: true, plazaId: true }, ...page }), async (user) => {
    if (await closeMemberAccount(user.plazaId, user.id, noticed)) result.closed += 1;
  });
  await each(
    await prisma.user.findMany({
      where: { ...unused, inactivityNoticeAt: null },
      select: { id: true, name: true, email: true, plaza: { select: { name: true, slug: true } } },
      ...page,
    }),
    async (user) => {
      const deletesAt = new Date(now.getTime() + INACTIVITY_NOTICE_DAYS * DAY_MS);
      await sendMail({ to: [user.email], ...inactivityMail(user.name, user.plaza.name, user.plaza.slug, deletesAt) });
      // Después de enviar: si el proceso se corta, se avisa otra vez, pero nunca se elimina sin aviso.
      await prisma.user.updateMany({ where: { ...unused, id: user.id }, data: { inactivityNoticeAt: now } });
      result.noticed += 1;
    }
  );
  return result;
}
