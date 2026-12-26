// Funciones puras del proxy: no dependen del runtime de Cloudflare para poder
// probarlas con Node. No registran valores de variables ni secretos.

export const CONTAINER_PORT = 4000;

/** Variables que el contenedor necesita siempre. */
export const REQUIRED_KEYS = ["DATABASE_URL", "JWT_SECRET", "CLIENT_URL", "IMAGE_STORAGE"] as const;

/**
 * Variables opcionales que lee server/src. Solo se pasan si están definidas y no vacías.
 * Secretos: STRIPE_*, ANTHROPIC_API_KEY, LEAD_IP_HASH_KEY, TOTP_ENCRYPTION_KEY,
 * LOYVANTA_STORAGE_EMAIL y LOYVANTA_STORAGE_PASSWORD. TOTP_ENCRYPTION_KEY es opcional aquí, pero
 * la API con plazas no arranca en producción sin ella (server/src/lib/productionConfig.ts).
 * El resto es configuración. LOCAL_UPLOADS_PERSISTENT se excluye a propósito: el disco
 * del contenedor es efímero. PORT y NODE_ENV se fijan aquí.
 */
export const OPTIONAL_KEYS = [
  "STRIPE_SECRET_KEY",
  "STRIPE_WEBHOOK_SECRET",
  "MERCADOPAGO_ACCESS_TOKEN",
  "MERCADOPAGO_WEBHOOK_SECRET",
  "BUSINESS_BILLING",
  "BUSINESS_TERMS_VERSION",
  "BUSINESS_TERMS_URL",
  "SMTP_URL",
  "MAIL_FROM",
  "JOBS_SECRET",
  "MEMBER_NOTICE_VERSION",
  "MEMBER_RETENTION",
  "ANTHROPIC_API_KEY",
  "LOYVANTA_STORAGE_EMAIL",
  "LOYVANTA_STORAGE_PASSWORD",
  "CORS_ALLOWED_ORIGINS",
  "ASSISTANT_MODEL",
  "ASSISTANT_EFFORT",
  "ASSISTANT_MAX_STEPS",
  "ASSISTANT_RATE_LIMIT",
  "ASSISTANT_DAILY_BUDGET_USD",
  "ASSISTANT_DAILY_BUDGET_USD_PER_PLAZA",
  "AUTH_RATE_WINDOW_MS",
  "LOGIN_MAX_FAILURES_PER_EMAIL",
  "LOGIN_MAX_FAILURES_PER_IP",
  "REGISTER_MAX_PER_IP",
  "LEADS_MAX_PER_IP",
  "LEADS_RATE_WINDOW_MS",
  "LEADS_MAX_GLOBAL_PER_HOUR",
  "LEADS_MAX_PER_EMAIL_PER_DAY",
  "LEAD_IP_HASH_KEY",
  "TOTP_ENCRYPTION_KEY",
  "PURCHASE_MXN_DAILY_LIMIT_PER_STORE",
  "PURCHASE_MXN_DAILY_LIMIT_PER_MEMBER",
  "PURCHASES_DAILY_LIMIT_PER_STORE",
  "FRAUD_ALERT_BURST_COUNT",
  "FRAUD_ALERT_BURST_WINDOW_MINUTES",
  "FRAUD_ALERT_LARGE_TICKET_MXN",
  "FRAUD_ALERT_MEMBER_DAILY_MXN",
  "FRAUD_ALERT_STORE_DAILY_MXN",
  "CHECKIN_DAILY_LIMIT",
  "UPLOADS_MAX_PER_HOUR",
  "LOYVANTA_STORAGE_URL",
  "LOYVANTA_STORAGE_PUBLISHABLE_KEY",
  "LOYVANTA_STORAGE_USER_ID",
] as const;

export class ConfigError extends Error {}

/**
 * Presupuesto de conexiones: `loyvanta_api` tiene CONNECTION LIMIT 5 en el pooler de sesión
 * y hay POOL_SIZE = 2 instancias, así que cada una abre como máximo 2 (4 en total, una libre).
 */
export const MAX_CONNECTION_LIMIT = 2;
export const DEFAULT_POOL_TIMEOUT_S = 10;
const MAX_POOL_TIMEOUT_S = 60;

/**
 * Valida DATABASE_URL y fija `connection_limit` y `pool_timeout` si faltan. Los parámetros
 * nuevos se añaden al final del texto original para no recodificar los existentes. Los
 * errores nombran solo la variable, nunca su valor.
 */
export function withConnectionBudget(raw: string): string {
  // new URL() recorta espacios y descarta tabuladores o saltos de línea en silencio: un
  // secreto pegado con un salto de línea final funcionaría distinto en el contenedor.
  if (raw !== raw.trim() || /[\s\u0000-\u001f\u007f]/.test(raw)) {
    throw new ConfigError("DATABASE_URL no debe incluir espacios ni caracteres de control");
  }
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new ConfigError("DATABASE_URL no es una URL válida");
  }
  if (url.protocol !== "postgresql:" && url.protocol !== "postgres:") {
    throw new ConfigError("DATABASE_URL debe usar el protocolo postgresql");
  }
  if (raw.includes("#")) throw new ConfigError("DATABASE_URL no debe incluir un fragmento (#)");

  const additions: string[] = [];
  const limits = url.searchParams.getAll("connection_limit");
  if (limits.length === 0) {
    additions.push(`connection_limit=${MAX_CONNECTION_LIMIT}`);
  } else if (limits.length > 1 || !isIntegerInRange(limits[0], 1, MAX_CONNECTION_LIMIT)) {
    throw new ConfigError(`DATABASE_URL: connection_limit debe ser un entero entre 1 y ${MAX_CONNECTION_LIMIT}`);
  }
  const timeouts = url.searchParams.getAll("pool_timeout");
  if (timeouts.length === 0) {
    additions.push(`pool_timeout=${DEFAULT_POOL_TIMEOUT_S}`);
  } else if (timeouts.length > 1 || !isIntegerInRange(timeouts[0], 1, MAX_POOL_TIMEOUT_S)) {
    throw new ConfigError(`DATABASE_URL: pool_timeout debe ser un entero entre 1 y ${MAX_POOL_TIMEOUT_S}`);
  }
  if (additions.length === 0) return raw;
  const separator = !raw.includes("?") ? "?" : raw.endsWith("?") || raw.endsWith("&") ? "" : "&";
  return `${raw}${separator}${additions.join("&")}`;
}

function isIntegerInRange(value: string, min: number, max: number): boolean {
  if (!/^[0-9]{1,3}$/.test(value)) return false;
  const n = Number(value);
  return n >= min && n <= max;
}

/**
 * Construye el entorno del contenedor solo con las claves permitidas. Los errores
 * mencionan nombres de variables, nunca sus valores.
 */
export function buildContainerEnv(source: Record<string, unknown>): Record<string, string> {
  if (source.NODE_ENV !== undefined && source.NODE_ENV !== "production") {
    throw new ConfigError("NODE_ENV debe ser production");
  }
  const missing = REQUIRED_KEYS.filter((key) => !isNonEmptyString(source[key]));
  if (missing.length > 0) {
    throw new ConfigError(`Faltan variables requeridas: ${missing.join(", ")}`);
  }
  const env: Record<string, string> = { NODE_ENV: "production", PORT: String(CONTAINER_PORT) };
  for (const key of [...REQUIRED_KEYS, ...OPTIONAL_KEYS]) {
    const value = source[key];
    if (isNonEmptyString(value)) env[key] = value;
  }
  env.DATABASE_URL = withConnectionBudget(env.DATABASE_URL);
  return env;
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim() !== "";
}

const HOP_BY_HOP = new Set([
  "connection",
  "keep-alive",
  "proxy-authenticate",
  "proxy-authorization",
  "proxy-connection",
  "te",
  "trailer",
  "transfer-encoding",
  "upgrade",
]);

// Encabezados que solo el proxy puede fijar: si los envía el cliente, se descartan
// para que no pueda falsificar su IP ante los límites de intentos de la API.
const CLIENT_CONTROLLED = new Set(["host", "forwarded", "x-forwarded-for", "x-forwarded-proto", "x-forwarded-host", "x-real-ip"]);

const IP_PATTERN = /^[0-9A-Fa-f:.]{2,45}$/;

/** Devuelve la IP del cliente que fija Cloudflare, o null si falta o no parece una IP. */
export function clientIp(headers: Headers): string | null {
  const value = headers.get("cf-connecting-ip")?.trim() ?? "";
  return IP_PATTERN.test(value) ? value : null;
}

/** Quita encabezados hop-by-hop, incluidos los que nombra Connection. */
export function stripHopByHop(headers: Headers): Headers {
  const result = new Headers(headers);
  const named = (headers.get("connection") ?? "")
    .split(",")
    .map((name) => name.trim().toLowerCase())
    .filter(Boolean);
  for (const name of [...HOP_BY_HOP, ...named]) result.delete(name);
  return result;
}

/**
 * Encabezados para la petición al contenedor. La API usa `trust proxy` = 1, así que
 * req.ip es la última entrada de X-Forwarded-For: se reemplaza por la IP de
 * CF-Connecting-IP (una sola entrada) en vez de añadirla a la que mande el cliente.
 */
export function forwardRequestHeaders(incoming: Headers, protocol: string): Headers {
  const headers = stripHopByHop(incoming);
  for (const name of [...headers.keys()]) {
    if (CLIENT_CONTROLLED.has(name) || name.startsWith("cf-")) headers.delete(name);
  }
  const ip = clientIp(incoming);
  if (ip) headers.set("x-forwarded-for", ip);
  headers.set("x-forwarded-proto", protocol === "https:" ? "https" : "http");
  return headers;
}

/** Encabezados de la respuesta del contenedor hacia el cliente. */
export function forwardResponseHeaders(incoming: Headers): Headers {
  return stripHopByHop(incoming);
}

/**
 * Elige una instancia del grupo fijo. Con IP, la misma IP va siempre a la misma
 * instancia (FNV-1a), así los límites en memoria por IP no se reparten.
 */
export function pickInstance(ip: string | null, poolSize: number, random: () => number = Math.random): number {
  if (poolSize <= 1) return 0;
  if (!ip) return Math.floor(random() * poolSize) % poolSize;
  let hash = 0x811c9dc5;
  for (let i = 0; i < ip.length; i++) {
    hash ^= ip.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash % poolSize;
}

/**
 * URL hacia el contenedor con la misma ruta y consulta. Se cambia solo el origen del URL
 * ya analizado, así una ruta como "//otro.host" no puede cambiar el destino.
 */
export function containerUrl(requestUrl: string): URL {
  const url = new URL(requestUrl);
  url.protocol = "http:";
  url.host = "container";
  url.username = "";
  url.password = "";
  url.hash = "";
  return url;
}

export function jsonError(status: number, error: string): Response {
  return new Response(JSON.stringify({ error }), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });
}

export interface HealthOptions {
  /** Hace una petición a /health; debe rechazar o devolver ok=false si no está listo. */
  probe: () => Promise<{ ok: boolean }>;
  /** false si el contenedor se detuvo: se deja de esperar. */
  isRunning: () => boolean;
  deadlineMs: number;
  intervalMs: number;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
}

/** Espera a que /health responda 2xx con reintentos acotados. Devuelve true si quedó listo. */
export async function waitForHealthy(options: HealthOptions): Promise<boolean> {
  const now = options.now ?? Date.now;
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const deadline = now() + options.deadlineMs;
  while (now() < deadline) {
    if (!options.isRunning()) return false;
    try {
      if ((await options.probe()).ok) return true;
    } catch {
      // El puerto aún no acepta conexiones.
    }
    await sleep(options.intervalMs);
  }
  return false;
}

/**
 * Huella SHA-256 del entorno del contenedor (claves ordenadas). Se guarda en el Durable
 * Object para detectar que un secreto o variable cambió y reemplazar el contenedor vivo,
 * que conserva el entorno con el que arrancó. Nunca se registra.
 */
export async function envFingerprint(env: Record<string, string>): Promise<string> {
  const canonical = JSON.stringify(Object.keys(env).sort().map((key) => [key, env[key]]));
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(canonical));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
