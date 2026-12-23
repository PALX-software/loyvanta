import axios, { AxiosHeaders, isAxiosError } from "axios";
import { Platform } from "react-native";
import { getToken } from "../lib/tokenStorage";

export { TOKEN_KEY } from "../lib/tokenStorage";

function devFallbackUrl() {
  // Android emulator maps host localhost to 10.0.2.2; iOS simulator/web can use localhost.
  if (Platform.OS === "android") return "http://10.0.2.2:4000";
  return "http://localhost:4000";
}

/**
 * Production builds must point to an HTTPS API set at build time with EXPO_PUBLIC_API_URL.
 * Development keeps the local http fallbacks.
 */
export function resolveApiUrl(envUrl: string | undefined, isDev: boolean): string {
  const url = envUrl?.trim();
  if (isDev) return url || devFallbackUrl();
  if (!url) {
    throw new Error(
      "Configuración inválida: EXPO_PUBLIC_API_URL no está definida. Las compilaciones de producción requieren la URL HTTPS de la API."
    );
  }
  if (!/^https:\/\//i.test(url)) {
    throw new Error(`Configuración inválida: EXPO_PUBLIC_API_URL debe usar https:// en producción (valor actual: ${url}).`);
  }
  return url;
}

export const API_URL = resolveApiUrl(process.env.EXPO_PUBLIC_API_URL, __DEV__);

export const REQUEST_TIMEOUT_MS = 20_000;

export const api = axios.create({ baseURL: API_URL, timeout: REQUEST_TIMEOUT_MS });

api.interceptors.request.use(async (config) => {
  const token = await getToken();
  if (token) {
    config.headers = AxiosHeaders.from(config.headers ?? {});
    config.headers.set("Authorization", `Bearer ${token}`);
  }
  return config;
});

/* ---------- 401 handling: the session is cleared by AuthContext (logout) ---------- */

type UnauthorizedHandler = () => void;
let unauthorizedHandler: UnauthorizedHandler | null = null;

/** AuthContext registers its logout here; returns an unsubscribe function. */
export function setUnauthorizedHandler(handler: UnauthorizedHandler | null) {
  unauthorizedHandler = handler;
  return () => {
    if (unauthorizedHandler === handler) unauthorizedHandler = null;
  };
}

function isAuthEndpoint(url: string | undefined) {
  return !!url && /^\/?auth\//.test(url);
}

api.interceptors.response.use(undefined, async (error) => {
  if (isAxiosError(error) && error.response?.status === 401 && !isAuthEndpoint(error.config?.url)) {
    // Only react if the request was sent with the token that is still current, so a late 401
    // from a previous session cannot sign out a user who just logged in again.
    const sent = AxiosHeaders.from(error.config?.headers ?? {}).get("Authorization");
    const current = await getToken();
    if (current && sent === `Bearer ${current}`) unauthorizedHandler?.();
  }
  return Promise.reject(error);
});

/** True when the request failed with a 401 (session expired); the interceptor already logged out. */
export function isUnauthorized(err: unknown) {
  return isAxiosError(err) && err.response?.status === 401;
}

/** True when there was no response (offline, timeout): the server may or may not have applied the action. */
export function isNoResponse(err: unknown) {
  return isAxiosError(err) && !err.response;
}

/** Spanish error message from the server body, if it sent one. */
export function serverMessage(err: unknown): string | null {
  if (!isAxiosError(err)) return null;
  const msg = (err.response?.data as { error?: unknown } | undefined)?.error;
  return typeof msg === "string" && msg.trim() ? msg : null;
}
