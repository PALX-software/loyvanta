// Validación del registro de socios antes de enviarlo, con las reglas del servidor
// (server/src/routes/auth.ts). Sin dependencias, para probarla con `node --test`.

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export const MIN_MEMBER_PASSWORD = 6;

/** Primer problema del registro, o null si los datos están completos. */
export function registrationError(data: { plazaSlug: string; name: string; email: string; password: string; adult: boolean }): string | null {
  if (!data.plazaSlug) return "Elige tu plaza para continuar.";
  if (data.name.trim().length < 2) return "Escribe tu nombre (al menos 2 letras).";
  if (!EMAIL.test(data.email.trim())) return "Escribe un correo electrónico válido.";
  if (data.password.length < MIN_MEMBER_PASSWORD) return `La contraseña debe tener al menos ${MIN_MEMBER_PASSWORD} caracteres.`;
  if (!data.adult) return "Para registrarte, confirma que tienes al menos 18 años.";
  return null;
}
