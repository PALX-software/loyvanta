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
    throw new Error(body.error?.formErrors?.[0] || body.error || `Request failed (${res.status})`);
  }
  return res.json();
}

export function fileUrl(path?: string | null) {
  if (!path) return null;
  return `${API_URL}${path}`;
}

export const ADMIN_TOKEN_KEY = "elevva_admin_token";
export const RETAILER_TOKEN_KEY = "elevva_retailer_token";
export const MEMBER_TOKEN_KEY = "elevva_member_token";
