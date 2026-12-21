const API_URL = process.env.NEXT_PUBLIC_API_URL || "http://localhost:4000";

export function getToken(key: string) {
  if (typeof window === "undefined") return null;
  return localStorage.getItem(key);
}

export function setToken(key: string, value: string) {
  localStorage.setItem(key, value);
}

export function clearToken(key: string) {
  localStorage.removeItem(key);
}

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
  const res = await fetch(`${API_URL}${path}`, {
    ...options,
    headers: {
      ...(options.body && !(options.body instanceof FormData) ? { "Content-Type": "application/json" } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...options.headers,
    },
  });

  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new ApiError(body.error?.formErrors?.[0] || body.error || `Request failed (${res.status})`, res.status);
  }
  return res.json();
}

export function fileUrl(path?: string | null) {
  if (!path) return null;
  return `${API_URL}${path}`;
}

export const ADMIN_TOKEN_KEY = "loyvanta_admin_token";
export const RETAILER_TOKEN_KEY = "loyvanta_retailer_token";
export const MEMBER_TOKEN_KEY = "loyvanta_member_token";
