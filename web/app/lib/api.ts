import { apiErrorMessage } from "./apiError";
import { clearToken, getToken, markVerifyPending, roleForTokenKey, trackWrite } from "./session";

export {
  ADMIN_TOKEN_KEY,
  clearToken,
  getToken,
  MEMBER_TOKEN_KEY,
  RETAILER_TOKEN_KEY,
  setToken,
} from "./session";

const API_URL = process.env.NEXT_PUBLIC_API_URL || "http://localhost:4000";

// Los inicios de sesión responden 401 por credenciales incorrectas, no por sesión vencida.
const LOGIN_PATH = /\/auth\/login$/;
// Preguntas al asistente: no modifican datos, así que no piden verificar al perder la sesión.
const READ_ONLY_POSTS = /^\/assistant\/chat(\?|$)/;

/** Error thrown by apiFetch; carries the HTTP status so callers can branch on it (e.g. 429/503). */
export class ApiError extends Error {
  status: number;
  /** Código de negocio opcional del servidor (p. ej. "DAILY_LIMIT"). */
  code?: string;

  constructor(message: string, status: number, code?: string) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
  }
}

export interface ApiFetchOptions extends RequestInit {
  /**
   * Reintento de una operación cuyo primer intento quedó sin confirmar. Si la sesión se rechaza,
   * el inicio de sesión pedirá verificar si se completó (?verificar=1).
   */
  outcomeUnknown?: boolean;
}

export function isWriteRequest(method: string, path: string) {
  return method !== "GET" && method !== "HEAD" && !(method === "POST" && READ_ONLY_POSTS.test(path));
}

export async function apiFetch<T>(
  path: string,
  tokenKey: string,
  { outcomeUnknown, ...options }: ApiFetchOptions = {}
): Promise<T> {
  const token = getToken(tokenKey);
  const method = (options.method ?? "GET").toUpperCase();
  const release = isWriteRequest(method, path) ? trackWrite(tokenKey) : () => {};
  let res: Response;
  try {
    res = await fetch(`${API_URL}${path}`, {
      ...options,
      headers: {
        ...(options.body && !(options.body instanceof FormData) ? { "Content-Type": "application/json" } : {}),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...options.headers,
      },
    });
  } finally {
    release();
  }

  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    const message = apiErrorMessage(body, res.status);
    const code = typeof body.code === "string" ? body.code : undefined;
    if (token && isSessionRejected(res.status, code) && !LOGIN_PATH.test(path) && getToken(tokenKey) === token) {
      // Solo borra la sesión con la que se hizo la petición, no una iniciada después.
      if (roleForTokenKey(tokenKey)) {
        // La petición ya terminó, pero un intento anterior pudo haberse aplicado.
        if (outcomeUnknown) markVerifyPending(tokenKey);
        clearToken(tokenKey);
      }
    }
    throw new ApiError(message, res.status, code);
  }
  return res.json();
}

/**
 * 401: token vencido, inválido o de una cuenta eliminada.
 * 403 con código "FORBIDDEN": el token es de otro rol (requireRole). Otros 403, como
 * "Comercio inactivo", son reglas de negocio y no cierran la sesión.
 */
export function isSessionRejected(status: number, code: string | undefined) {
  return status === 401 || (status === 403 && code === "FORBIDDEN");
}

export function fileUrl(path?: string | null) {
  if (!path) return null;
  return `${API_URL}${path}`;
}
