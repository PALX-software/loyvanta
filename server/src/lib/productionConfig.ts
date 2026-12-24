import { isMailConfigured } from "./mail";
import { publishedTerms } from "./businessTerms";
import { memberNoticeVersion } from "./memberNotice";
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
  // Encrypts the superadmins' TOTP secrets (src/lib/totpSecretBox.ts); its own secret.
  if (!env.TOTP_ENCRYPTION_KEY || env.TOTP_ENCRYPTION_KEY.length < 32 || env.TOTP_ENCRYPTION_KEY === env.JWT_SECRET) {
    throw new Error("Set TOTP_ENCRYPTION_KEY (at least 32 characters, different from JWT_SECRET).");
  }
  let db: URL;
  let dbUser = "";
  try {
    db = new URL(env.DATABASE_URL ?? "");
    dbUser = decodeURIComponent(db.username);
  } catch {
    throw new Error("Set DATABASE_URL for the isolated Loyvanta schema.");
  }
  if (!["postgresql:", "postgres:"].includes(db.protocol) || db.searchParams.get("schema") !== "loyvanta"
    || db.searchParams.get("sslmode") !== "require"
    // Only the restricted API login (member of loyvanta_runtime) is accepted;
    // on the Supabase pooler the user name is "loyvanta_api.<project-ref>".
    || dbUser.split(".")[0] !== "loyvanta_api") {
    throw new Error("Production DATABASE_URL must use the restricted loyvanta_api login, SSL, and schema=loyvanta.");
  }
  // The shared Zeqhora project has PUBLIC-executable SECURITY DEFINER
  // functions. An external SQL login must not be enabled there until its
  // effective privileges (including those functions) have been remediated.
  const sharedProjectRef = "xbdowxyqbukfeewmimgo";
  if (db.hostname.toLowerCase().split(".").includes(sharedProjectRef)
      || dbUser.toLowerCase().split(".").includes(sharedProjectRef)) {
    throw new Error("Loyvanta production must not connect to the shared Zeqhora database until its effective privileges have been reviewed.");
  }
  if (!env.CLIENT_URL || allowedOrigins(env).length === 0) {
    throw new Error("Set CLIENT_URL to the verified HTTPS front-end origin.");
  }
  // Mercado Pago is optional; once its access token is set, the webhook secret is required.
  if (env.MERCADOPAGO_ACCESS_TOKEN || env.MERCADOPAGO_WEBHOOK_SECRET) {
    if (!env.MERCADOPAGO_ACCESS_TOKEN || !env.MERCADOPAGO_WEBHOOK_SECRET || env.MERCADOPAGO_WEBHOOK_SECRET.length < 16) {
      throw new Error("Set both MERCADOPAGO_ACCESS_TOKEN and MERCADOPAGO_WEBHOOK_SECRET (at least 16 characters) to enable Mercado Pago.");
    }
  }
  // Real charges to stores and plazas need an explicit value and working credentials.
  if (env.BUSINESS_BILLING && !["on", "off"].includes(env.BUSINESS_BILLING)) throw new Error("BUSINESS_BILLING must be on or off.");
  if (env.BUSINESS_BILLING === "on" && !env.MERCADOPAGO_ACCESS_TOKEN) {
    throw new Error("BUSINESS_BILLING=on needs MERCADOPAGO_ACCESS_TOKEN and MERCADOPAGO_WEBHOOK_SECRET.");
  }
  if (env.BUSINESS_BILLING === "on" && !publishedTerms(env)) {
    throw new Error("BUSINESS_BILLING=on needs the published terms: BUSINESS_TERMS_VERSION and BUSINESS_TERMS_URL (https).");
  }
  // Every renewal must be announced by e-mail; a daily job sends the notices.
  // Un salto de línea guardado con el secreto haría que la tarea recibiera siempre 401.
  if (env.JOBS_SECRET && !/^\S{32,}$/.test(env.JOBS_SECRET)) throw new Error("JOBS_SECRET needs at least 32 characters, without spaces or line breaks.");
  if ((env.SMTP_URL || env.MAIL_FROM) && !isMailConfigured(env)) {
    throw new Error("Set both SMTP_URL (smtp:// or smtps://, with special characters escaped as %XX) and MAIL_FROM (an e-mail address) to send mail.");
  }
  if (env.BUSINESS_BILLING === "on" && !(isMailConfigured(env) && env.JOBS_SECRET)) {
    throw new Error("BUSINESS_BILLING=on needs SMTP_URL, MAIL_FROM and JOBS_SECRET to announce renewals.");
  }
  if (env.MEMBER_NOTICE_VERSION && !memberNoticeVersion(env)) {
    throw new Error("MEMBER_NOTICE_VERSION must be the date of the published member privacy notice (YYYY-MM-DD).");
  }
  if (env.MEMBER_RETENTION && !["on", "off"].includes(env.MEMBER_RETENTION)) throw new Error("MEMBER_RETENTION must be on or off.");
  if (env.MEMBER_RETENTION === "on" && !(isMailConfigured(env) && env.JOBS_SECRET)) {
    throw new Error("MEMBER_RETENTION=on needs SMTP_URL, MAIL_FROM and JOBS_SECRET to warn members before deleting unused accounts.");
  }
  if (env.MEMBER_NOTICE_VERSION && env.MEMBER_RETENTION !== "on") {
    console.warn("[conservacion] El aviso de privacidad para socios está publicado y MEMBER_RETENTION está apagado: nada elimina los datos en los plazos que promete.");
  }
  const storage = imageStorageSettings(env);
  if (storage.provider === "supabase" && new URL(storage.origin).hostname === sharedProjectRef + ".supabase.co") {
    throw new Error("Use a separate, audited Loyvanta Storage project; the shared Zeqhora Auth policies have not been cleared.");
  }
}
