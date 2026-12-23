import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { z } from "zod";

export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const BUCKET = "loyvanta-stores";
const KEY_PATTERN = "(?:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|[0-9]{13}-[0-9]{1,10})\\.(?:jpg|jpeg|png|webp)";
const KEY = new RegExp(`^${KEY_PATTERN}$`, "i");
/**
 * Ruta que devuelve el endpoint de carga ("/uploads/<clave>"); no admite consulta ni otro origen.
 * Sensible a mayúsculas: save() genera "/uploads/<uuid en minúsculas>.<jpg|png|webp>". Las
 * claves antiguas ("<13 dígitos>-<dígitos>.<ext>") solo admiten la extensión en mayúsculas.
 */
const UPLOAD_PATH =
  /^\/uploads\/(?:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(?:jpg|jpeg|png|webp)|[0-9]{13}-[0-9]{1,10}\.(?:[jJ][pP][eE]?[gG]|[pP][nN][gG]|[wW][eE][bB][pP]))$/;

/**
 * Campos de imagen de perfiles (logo, portada, fachada): solo vacío, null o una ruta devuelta
 * por la carga. Evita URLs externas (rastreadores) y esquemas como javascript:.
 */
export const imageUrlSchema = z
  .union([z.literal(""), z.string().regex(UPLOAD_PATH, "La imagen debe subirse con el botón de carga")])
  .nullable()
  .optional();
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const uploadsDir = path.join(__dirname, "..", "..", "uploads");

export class ImageError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

type ImageMime = "image/jpeg" | "image/png" | "image/webp";
const extensions: Record<ImageMime, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" };

export function imageMime(bytes: Buffer): ImageMime {
  if (bytes.length > MAX_IMAGE_BYTES) throw new ImageError(413, "La imagen supera 5 MiB");
  if (bytes.length >= 4 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff &&
      bytes[bytes.length - 2] === 0xff && bytes[bytes.length - 1] === 0xd9) return "image/jpeg";
  if (bytes.length >= 24 && bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])) &&
      bytes.toString("ascii", 12, 16) === "IHDR") return "image/png";
  if (bytes.length >= 16 && bytes.toString("ascii", 0, 4) === "RIFF" &&
      bytes.toString("ascii", 8, 12) === "WEBP" &&
      ["VP8 ", "VP8L", "VP8X"].includes(bytes.toString("ascii", 12, 16))) return "image/webp";
  throw new ImageError(415, "Solo se permiten imágenes JPEG, PNG y WebP");
}

type Settings = { provider: "local" } | { provider: "disabled" } | {
  provider: "supabase"; origin: string; publicKey: string; email: string; password: string; userId: string;
};

export function imageStorageSettings(env: NodeJS.ProcessEnv = process.env): Settings {
  const provider = env.IMAGE_STORAGE ?? (env.NODE_ENV === "production" ? "" : "local");
  // Explicit opt-out for hosts without persistent image storage: uploads are refused
  // and nothing is written to disk or sent over the network.
  if (provider === "disabled") return { provider };
  if (provider === "local") {
    if (env.NODE_ENV === "production" && env.LOCAL_UPLOADS_PERSISTENT !== "true") {
      throw new Error("Production local images require a persistent volume; otherwise use Supabase Storage.");
    }
    return { provider };
  }
  if (provider !== "supabase") throw new Error("Set IMAGE_STORAGE to supabase or disabled, or explicitly configure persistent local storage.");
  let url: URL;
  try { url = new URL(env.LOYVANTA_STORAGE_URL ?? ""); }
  catch { throw new Error("Set LOYVANTA_STORAGE_URL to the Supabase HTTPS project origin."); }
  if (url.protocol !== "https:" || !/^[a-z0-9]+\.supabase\.co$/.test(url.hostname) ||
      url.origin !== env.LOYVANTA_STORAGE_URL || url.username || url.password) {
    throw new Error("Storage must use a verified Supabase HTTPS project origin without a path or trailing slash.");
  }
  const { LOYVANTA_STORAGE_PUBLISHABLE_KEY: publicKey, LOYVANTA_STORAGE_EMAIL: email,
    LOYVANTA_STORAGE_PASSWORD: password, LOYVANTA_STORAGE_USER_ID: userId } = env;
  if (!publicKey?.startsWith("sb_publishable_") || !email || !password || !userId || !UUID.test(userId)) {
    throw new Error("Use a dedicated Storage Auth account, its UUID and a Supabase publishable key (never a service key).");
  }
  return { provider, origin: url.origin, publicKey, email, password, userId };
}

interface ImageStore {
  readonly uploadsEnabled: boolean;
  save(bytes: Buffer, declaredMime: string): Promise<string>;
  read(key: string): Promise<{ bytes: Buffer; mime: ImageMime }>;
}

const unavailable = () => new ImageError(503, "Almacenamiento de imágenes temporalmente no disponible");
export const UPLOADS_DISABLED_MESSAGE = "La carga de imágenes aún no está disponible";
const disabled = () => new ImageError(503, UPLOADS_DISABLED_MESSAGE);
const missing = () => new ImageError(404, "Imagen no encontrada");

function validateKey(key: string) {
  if (!KEY.test(key)) throw missing();
}

async function safeFetch(fetcher: typeof fetch, url: string, init: RequestInit) {
  try { return await fetcher(url, { ...init, redirect: "error", signal: AbortSignal.timeout(15000) }); }
  catch { throw unavailable(); }
}

async function limitedBody(response: Response): Promise<Buffer> {
  const declared = Number(response.headers.get("content-length"));
  if (declared > MAX_IMAGE_BYTES || !response.body) {
    await response.body?.cancel().catch(() => {});
    throw unavailable();
  }
  const reader = response.body.getReader();
  const chunks: Buffer[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.length;
      if (total > MAX_IMAGE_BYTES) {
        await reader.cancel().catch(() => {});
        throw unavailable();
      }
      chunks.push(Buffer.from(value));
    }
    return Buffer.concat(chunks, total);
  } catch { throw unavailable(); }
  finally { reader.releaseLock(); }
}

export function createImageStore(env: NodeJS.ProcessEnv = process.env, fetcher: typeof fetch = fetch, localDir = uploadsDir): ImageStore {
  const config = imageStorageSettings(env);
  let token: { value: string; expiresAt: number } | undefined;
  let loginInFlight: Promise<string> | undefined;
  async function accessToken(): Promise<string> {
    if (config.provider !== "supabase") throw unavailable();
    if (token && token.expiresAt > Date.now() + 60000) return token.value;
    if (!loginInFlight) {
      const settings = config;
      loginInFlight = (async () => {
        const response = await safeFetch(fetcher, settings.origin + "/auth/v1/token?grant_type=password", {
          method: "POST",
          headers: { apikey: settings.publicKey, "Content-Type": "application/json" },
          body: JSON.stringify({ email: settings.email, password: settings.password })
        });
        if (!response.ok) throw unavailable();
        const parsed = z.object({
          access_token: z.string().min(1),
          expires_in: z.number().int().positive().max(86400),
          user: z.object({ id: z.string() }),
        }).safeParse(await response.json().catch(() => null));
        if (!parsed.success || parsed.data.user.id !== settings.userId) throw unavailable();
        const session = parsed.data;
        token = { value: session.access_token, expiresAt: Date.now() + session.expires_in * 1000 };
        return token.value;
      })().finally(() => { loginInFlight = undefined; });
    }
    return loginInFlight;
  }

  async function storageRequest(key: string, operation: "read" | "save", bytes?: Buffer, mime?: ImageMime) {
    if (config.provider !== "supabase") throw unavailable();
    validateKey(key);
    const url = config.origin + "/storage/v1/object/" + (operation === "read" ? "authenticated/" : "") + BUCKET + "/" + key;
    for (let attempt = 0; attempt < 2; attempt++) {
      const jwt = await accessToken();
      const response = await safeFetch(fetcher, url, {
        method: operation === "read" ? "GET" : "POST",
        headers: {
          apikey: config.publicKey, Authorization: "Bearer " + jwt,
          ...(operation === "save" ? { "Content-Type": mime!, "x-upsert": "false" } : {})
        },
        ...(operation === "save" ? { body: new Uint8Array(bytes!) } : {})
      });
      if (response.status === 401 && attempt === 0) {
        await response.body?.cancel().catch(() => {});
        if (token?.value === jwt) token = undefined;
        continue;
      }
      if (operation === "read" && response.status === 404) { await response.body?.cancel().catch(() => {}); throw missing(); }
      if (!response.ok) { await response.body?.cancel().catch(() => {}); throw unavailable(); }
      return response;
    }
    throw unavailable();
  }

  if (config.provider === "disabled") {
    return {
      uploadsEnabled: false,
      async save() { throw disabled(); },
      async read() { throw missing(); },
    };
  }

  return {
    uploadsEnabled: true,
    async save(bytes, declaredMime) {
      const mime = imageMime(bytes);
      if (mime !== declaredMime) throw new ImageError(415, "El contenido no coincide con el tipo de imagen indicado");
      const key = randomUUID() + "." + extensions[mime];
      if (config.provider === "local") {
        await fs.mkdir(localDir, { recursive: true });
        await fs.writeFile(path.join(localDir, key), bytes, { flag: "wx" });
      } else {
        const response = await storageRequest(key, "save", bytes, mime);
        await response.body?.cancel().catch(() => {});
      }
      return "/uploads/" + key;
    },
    async read(key) {
      validateKey(key);
      let bytes: Buffer;
      if (config.provider === "local") {
        try {
          const file = path.join(localDir, key);
          if ((await fs.stat(file)).size > MAX_IMAGE_BYTES) throw missing();
          bytes = await fs.readFile(file);
        } catch (error) {
          if (error instanceof ImageError) throw error;
          if ((error as NodeJS.ErrnoException).code === "ENOENT") throw missing();
          throw unavailable();
        }
      } else {
        bytes = await limitedBody(await storageRequest(key, "read"));
      }
      try {
        const mime = imageMime(bytes);
        const suffix = key.split(".").pop()?.toLowerCase();
        if (suffix !== extensions[mime] && !(mime === "image/jpeg" && suffix === "jpeg")) throw missing();
        return { bytes, mime };
      } catch { throw missing(); }
    }
  };
}

let shared: ImageStore | undefined;
export function imageStore() {
  return shared ??= createImageStore();
}

/** Discards the cached store so the next call re-reads the environment (tests only). */
export function resetImageStore() {
  shared = undefined;
}
