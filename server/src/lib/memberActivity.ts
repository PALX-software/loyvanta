import { prisma } from "./prisma";

const DAY_MS = 24 * 60 * 60 * 1000;

/** Datos de una cuenta que se acaba de usar: cancela también el aviso de eliminación por falta de uso. */
export const usedNow = (now = new Date()) => ({ lastActiveAt: now, inactivityNoticeAt: null });

/** Anota el uso de una sesión, como mucho una vez al día. Un fallo no debe cerrar el paso al socio. */
export async function touchMember(user: { id: string; lastActiveAt: Date }) {
  const now = new Date();
  if (now.getTime() - user.lastActiveAt.getTime() < DAY_MS) return;
  await prisma.user.updateMany({ where: { id: user.id }, data: usedNow(now) }).catch((err) => console.error(err));
}
