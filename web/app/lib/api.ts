import { clearToken, getToken, roleForTokenKey, trackWrite } from "./session";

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

/** Error thrown by apiFetch; carries the HTTP status so callers can branch on it (e.g. 429/503). */
export class ApiError extends Error {
  status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
}

export async function apiFetch<T>(
  path: string,
  tokenKey: string,
  options: RequestInit = {}
): Promise<T> {
  const token = getToken(tokenKey);
  const method = (options.method ?? "GET").toUpperCase();
  const release = method === "GET" || method === "HEAD" ? () => {} : trackWrite(tokenKey);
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
    const message = body.error?.formErrors?.[0] || body.error || `Request failed (${res.status})`;
    if (token && isSessionRejected(res.status, message) && !LOGIN_PATH.test(path) && getToken(tokenKey) === token) {
      // Solo borra la sesión con la que se hizo la petición, no una iniciada después.
      if (roleForTokenKey(tokenKey)) clearToken(tokenKey);
    }
    throw new ApiError(message, res.status);
  }
  return res.json();
}

/**
 * 401: token vencido, inválido o de una cuenta eliminada.
 * 403 "Forbidden": el token es de otro rol (requireRole). Otros 403, como "Comercio inactivo",
 * son reglas de negocio y no cierran la sesión.
 */
export function isSessionRejected(status: number, message: string) {
  return status === 401 || (status === 403 && message === "Forbidden");
}

export function fileUrl(path?: string | null) {
  if (!path) return null;
  return `${API_URL}${path}`;
}
