// Validación de los formularios de acceso antes de enviarlos. Sin dependencias para poder
// probarla con `node --test` (web/scripts/mobile-auth-validation.test.mjs).
// Mismas reglas que el servidor (server/src/routes/auth.ts).

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Primer problema del registro, en español, o null si los datos están completos. */
export function registerError(name: string, email: string, password: string): string | null {
  if (name.trim().length < 2) return "Escribe tu nombre (al menos 2 letras).";
  if (!EMAIL.test(email.trim())) return "Escribe un correo electrónico válido.";
  if (password.length < 6) return "La contraseña debe tener al menos 6 caracteres.";
  return null;
}

/** Primer problema del inicio de sesión, en español, o null. */
export function loginError(email: string, password: string): string | null {
  if (!EMAIL.test(email.trim())) return "Escribe un correo electrónico válido.";
  if (password.length === 0) return "Escribe tu contraseña.";
  return null;
}

/** Primer problema del cambio de contraseña, en español, o null. */
export function newPasswordError(current: string, next: string, confirm: string): string | null {
  if (current.length === 0) return "Escribe tu contraseña actual.";
  if (next.length < 8) return "La contraseña nueva debe tener al menos 8 caracteres.";
  if (next !== confirm) return "Las contraseñas nuevas no coinciden.";
  return null;
}
