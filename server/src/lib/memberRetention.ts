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
const PARALLEL = 5;
/** Un envío a medias (se cayó el proceso) se vuelve a intentar pasado este tiempo. */
const CLAIM_MS = 15 * 60_000;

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

/** El servidor de correo rechazó al destinatario para siempre: reintentar no lo arregla. Si rechaza al remitente, el fallo es nuestro. */
const isRejected = (err: unknown) => {
  const { code, command, responseCode } = err as { code?: string; command?: string; responseCode?: number };
  return code === "EENVELOPE" && command === "RCPT TO" && Number(responseCode) >= 500;
};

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
 * Las plazas que no están activas se saltan y sus avisos se anulan: sus socios no pueden entrar para
 * conservar la cuenta, así que al reactivarse vuelven a tener el plazo completo.
 * `undeliverable` son las direcciones que el correo rechaza: esas cuentas nunca se eliminan solas.
 */
export async function applyMemberRetention(now = new Date(), budgetMs = BUDGET_MS) {
  if (!isMailConfigured()) throw new Error("El correo no está configurado");
  const deadline = Date.now() + budgetMs;
  const result = { questions: 0, closed: 0, noticed: 0, needSupport: 0, undeliverable: 0, failed: 0, remaining: false };

  result.questions = (
    await prisma.assistantRun.deleteMany({ where: { role: "user", createdAt: { lt: monthsBefore(now, ASSISTANT_MONTHS) } } })
  ).count;

  await prisma.user.updateMany({
    where: { plaza: { status: { not: "ACTIVE" } }, inactivityNoticeAt: { not: null } },
    data: { inactivityNoticeAt: null },
  });

  const unused = {
    ...OPEN_ACCOUNT,
    plaza: { status: "ACTIVE" },
    lastActiveAt: { lt: monthsBefore(now, INACTIVE_MONTHS) },
  } satisfies Prisma.UserWhereInput;
  const noticed = { ...unused, inactivityNoticeAt: { lte: new Date(now.getTime() - INACTIVITY_NOTICE_DAYS * DAY_MS) } } satisfies Prisma.UserWhereInput;
  const oldest = [{ lastActiveAt: "asc" }, { id: "asc" }] satisfies Prisma.UserOrderByWithRelationInput[];

  const unnoticed = {
    ...unused,
    inactivityNoticeAt: null,
    OR: [{ inactivityTriedAt: null }, { inactivityTriedAt: { lt: new Date(now.getTime() - CLAIM_MS) } }],
  } satisfies Prisma.UserWhereInput;

  /** Aplica `task` a cada cuenta mientras haya tiempo. */
  async function each<T extends { id: string }>(rows: T[], task: (row: T) => Promise<void>) {
    if (rows.length === BATCH) result.remaining = true;
    const queue = rows.values();
    const worker = async () => {
      while (Date.now() < deadline) {
        const next = queue.next();
        if (next.done) return;
        const user = next.value.id;
        try {
          await task(next.value);
        } catch (err) {
          // Sin el error: el del servidor SMTP puede incluir la dirección.
          if (err instanceof OpenSubscriptionError) {
            result.needSupport += 1;
            console.error("[conservacion] Cuenta sin uso con un cobro anterior sin cerrar", { user });
          } else if (isRejected(err)) {
            result.undeliverable += 1;
            console.error("[conservacion] El correo de una cuenta sin uso no recibe mensajes", { user });
          } else {
            result.failed += 1;
            console.error("[conservacion] No se pudo avisar o eliminar una cuenta sin uso", { user });
          }
        }
      }
    };
    await Promise.all(Array.from({ length: PARALLEL }, worker));
    if (!queue.next().done) result.remaining = true;
  }

  await each(await prisma.user.findMany({ where: noticed, select: { id: true, plazaId: true }, orderBy: oldest, take: BATCH }), async (user) => {
    if (await closeMemberAccount(user.plazaId, user.id, noticed)) result.closed += 1;
  });
  await each(
    await prisma.user.findMany({
      where: unnoticed,
      select: { id: true, name: true, email: true, plaza: { select: { name: true, slug: true } } },
      // Primero a quien no se ha intentado avisar, para que las direcciones que fallan no detengan al resto.
      orderBy: [{ inactivityTriedAt: { sort: "asc", nulls: "first" } }, ...oldest],
      take: BATCH,
    }),
    async (user) => {
      // Aparta el envío para que dos ejecuciones a la vez no avisen dos veces.
      const claimed = await prisma.user.updateMany({ where: { ...unnoticed, id: user.id }, data: { inactivityTriedAt: now } });
      if (!claimed.count) return;
      const deletesAt = new Date(now.getTime() + INACTIVITY_NOTICE_DAYS * DAY_MS);
      await sendMail({ to: [user.email], ...inactivityMail(user.name, user.plaza.name, user.plaza.slug, deletesAt) });
      // Después de enviar: si el proceso se corta, se avisa otra vez, pero nunca se elimina sin aviso.
      await prisma.user.updateMany({ where: { ...unused, id: user.id }, data: { inactivityNoticeAt: now } });
      result.noticed += 1;
    }
  );
  return result;
}
