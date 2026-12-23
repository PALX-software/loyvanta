import { ApiError } from "./api";
import { GENERIC_ERROR_PREFIX } from "./apiError";

/** Mensaje en español para un intento de inicio de sesión fallido. */
export function loginErrorMessage(err: unknown) {
  if (err instanceof ApiError) {
    if (err.status === 401) return "Correo o contraseña incorrectos";
    if (err.status === 429) {
      return err.message.startsWith(GENERIC_ERROR_PREFIX) ? "Demasiados intentos. Espera unos minutos e intenta de nuevo." : err.message;
    }
    if (err.status === 400) return "Ingresa un correo y una contraseña válidos";
    if (err.status >= 500) return "No pudimos iniciar sesión. Intenta de nuevo en unos minutos.";
    return err.message;
  }
  return "No pudimos conectar con el servidor. Revisa tu conexión e intenta de nuevo.";
}
