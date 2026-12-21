import { imageStorageSettings } from "./imageStorage";

export function allowedOrigins(env: NodeJS.ProcessEnv = process.env): string[] {
  return [env.CLIENT_URL, ...(env.CORS_ALLOWED_ORIGINS ?? "").split(",")]
    .map((value) => value?.trim())
    .filter((value): value is string => Boolean(value))
    .map((value) => {
      const url = new URL(value);
      if (env.NODE_ENV === "production" && (url.protocol !== "https:" || url.pathname !== "/" || url.search || url.hash || url.username || url.password)) {
        throw new Error("Production CORS origins must be HTTPS origins without paths or credentials.");
      }
      return url.origin;
    });
}

export function assertProductionEnvironment(env: NodeJS.ProcessEnv = process.env) {
  if (env.NODE_ENV !== "production") return;
  if (!env.JWT_SECRET || env.JWT_SECRET.length < 32 || env.JWT_SECRET === "change-me") {
    throw new Error("Set a strong JWT_SECRET (at least 32 characters).");
  }
  let db: URL;
  try {
    db = new URL(env.DATABASE_URL ?? "");
  } catch {
    throw new Error("Set DATABASE_URL for the isolated Loyvanta schema.");
  }
  if (!["postgresql:", "postgres:"].includes(db.protocol) || db.searchParams.get("schema") !== "loyvanta"
    || db.searchParams.get("sslmode") !== "require"
    || !db.username || ["postgres", "supabase_admin", "service_role"].includes(db.username.split(".")[0])) {
    throw new Error("Production DATABASE_URL must use a restricted database login, SSL, and schema=loyvanta.");
  }
  if (!env.CLIENT_URL || allowedOrigins(env).length === 0) {
    throw new Error("Set CLIENT_URL to the verified HTTPS front-end origin.");
  }
  imageStorageSettings(env);
  if (env.ALLOW_SELF_SCAN === "true") {
    throw new Error("ALLOW_SELF_SCAN is forbidden in production.");
  }
}
