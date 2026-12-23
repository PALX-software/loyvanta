// Decide si una respuesta de error de la API invalida la sesión. Sin dependencias, para
// probarlo con `node --test` (scripts/session-rejection.test.mjs).

/**
 * 401: token vencido, inválido o de una cuenta eliminada.
 * 403 con código "FORBIDDEN": el token es de otro rol (requireRole). Otros 403, como
 * "Comercio inactivo" (STORE_INACTIVE), son reglas de negocio y no cierran la sesión.
 *
 * Compatibilidad temporal: la API anterior respondía al rol equivocado con
 * `{ error: "Forbidden" }` y sin `code`. Se acepta mientras la web nueva pueda convivir con esa
 * API durante el despliegue; se puede quitar cuando todas las instancias de la API envíen `code`.
 */
export function isSessionRejected(status: number, code: string | undefined, error?: unknown) {
  if (status === 401) return true;
  if (status !== 403) return false;
  return code === "FORBIDDEN" || (code === undefined && error === "Forbidden");
}
