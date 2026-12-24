/**
 * Versión publicada del aviso de privacidad para socios: la fecha del texto que muestra la web
 * (web/app/lib/memberNotice.ts). Sin ella el aviso y el registro en la web están cerrados.
 */
export function memberNoticeVersion(env: NodeJS.ProcessEnv = process.env): string | null {
  const version = env.MEMBER_NOTICE_VERSION;
  return version && /^\d{4}-\d{2}-\d{2}$/.test(version) ? version : null;
}

export const memberNoticeUrl = (env: NodeJS.ProcessEnv = process.env) =>
  `${env.CLIENT_URL || "http://localhost:3000"}/aviso-de-privacidad/socios/`;
