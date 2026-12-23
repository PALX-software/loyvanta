// Decide si una respuesta de error de la API invalida la sesión. Sin dependencias, para
// probarlo con `node --test` (scripts/session-rejection.test.mjs).

/**
 * 401: token vencido, inválido o de una cuenta eliminada.
 * 403 con código "FORBIDDEN": el token es de otro rol (requireRole).
 * 403 con "PLAZA_SUSPENDED" o "PLAZA_INACTIVE": la plaza de la sesión ya no admite a la cuenta.
 * Otros 403, como "Comercio inactivo" (STORE_INACTIVE) o "PASSWORD_CHANGE_REQUIRED", son
 * reglas de negocio y no cierran la sesión.
 *
 * Compatibilidad temporal: la API anterior respondía al rol equivocado con
 * `{ error: "Forbidden" }` y sin `code`. Se acepta mientras la web nueva pueda convivir con esa
 * API durante el despliegue; se puede quitar cuando todas las instancias de la API envíen `code`.
 */
export function isSessionRejected(status: number, code: string | undefined, error?: unknown) {
  if (status === 401) return true;
  if (status !== 403) return false;
  return PLAZA_CLOSED.has(code ?? "") || code === "FORBIDDEN" || (code === undefined && error === "Forbidden");
}

const PLAZA_CLOSED = new Set(["PLAZA_SUSPENDED", "PLAZA_INACTIVE"]);

/** La plaza de la sesión fue suspendida o todavía no está activa. */
export function isPlazaClosed(code: string | undefined) {
  return PLAZA_CLOSED.has(code ?? "");
}
