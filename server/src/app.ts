import cors from "cors";
import "dotenv/config";
import express, { NextFunction, Response } from "express";
import "express-async-errors";
import multer from "multer";
import { serveUpload } from "./lib/upload";
import { ImageError, imageStore } from "./lib/imageStorage";
import adminRouter from "./routes/admin";
import assistantRouter, { assistantAdminRouter } from "./routes/assistant";
import adminAuthRouter from "./routes/adminAuth";
import adminFraudAlertsRouter from "./routes/adminFraudAlerts";
import adminPlazaRouter from "./routes/adminPlaza";
import authRouter from "./routes/auth";
import couponsRouter from "./routes/coupons";
import pointsRouter from "./routes/points";
import publicLeadsRouter from "./routes/publicLeads";
import publicPlazasRouter from "./routes/publicPlazas";
import superadminAuthRouter from "./routes/superadminAuth";
import superadminRouter from "./routes/superadmin";
import retailerRouter from "./routes/retailer";
import retailerAuthRouter from "./routes/retailerAuth";
import jobsRouter from "./routes/jobs";
import storesRouter from "./routes/stores";
import subscriptionRouter from "./routes/subscription";
import { handleStripeWebhook } from "./routes/subscriptionWebhook";
import walletRouter from "./routes/wallet";
import memberAccountRouter from "./routes/memberAccount";
import memberEliteRouter from "./routes/memberElite";
import adminCampaignsRouter from "./routes/adminCampaigns";
import retailerCampaignsRouter from "./routes/retailerCampaigns";
import retailerPromotionsRouter from "./routes/retailerPromotions";
import { adminEliteRouter, retailerEliteRouter } from "./routes/businessElite";
import { handleMercadoPagoWebhook } from "./routes/mercadopagoWebhook";
import { allowedOrigins } from "./lib/productionConfig";
import { prisma } from "./lib/prisma";
import { checkReadiness, Readiness } from "./lib/migrationStatus";
import { AuthedRequest } from "./middleware/auth";
import { TenantScopeError } from "./lib/tenant";

const app = express();

// En producción la API corre detrás de exactamente un proxy de confianza, así que se confía
// en un solo salto y req.ip es la última entrada de X-Forwarded-For (la usan los límites de
// inicio de sesión, registro y leads):
// - Google Cloud Run (plan actual, infra/gcp-cloud-run): el Google Front End agrega la IP
//   real del cliente al final de X-Forwarded-For; lo que el cliente haya enviado queda a la
//   izquierda y se ignora. El DNS de la API debe apuntar a Cloud Run SIN el proxy de
//   Cloudflare (nube gris): con la nube naranja, la última entrada sería una IP de Cloudflare
//   compartida por muchos usuarios y el límite por IP bloquearía el login de todos a la vez.
//   Si se pone un balanceador HTTPS externo delante, este agrega su propia IP al final: subir
//   este valor a 2 y desplegar con `--ingress internal-and-cloud-load-balancing` para que
//   nadie llegue directo a la URL run.app.
// - Cloudflare Containers (alternativa, infra/cloudflare-api): el Worker reemplaza
//   X-Forwarded-For por CF-Connecting-IP (una sola entrada).
if (process.env.NODE_ENV === "production") app.set("trust proxy", 1);

// Only verified web origins may make browser requests in production. Native clients
// and monitoring probes need not send an Origin header.
const origins = process.env.NODE_ENV === "production" ? new Set(allowedOrigins()) : null;
app.use(cors({
  origin: (origin, callback) => callback(null, !origins || !origin || origins.has(origin)),
}));
// Stripe requires the raw body to verify webhook signatures, so this route
// must be registered before the global express.json() body parser.
app.post("/subscription/webhook", express.raw({ type: "application/json" }), handleStripeWebhook);

app.use(express.json());
// Mercado Pago signs ids and headers (not the body), so the parsed JSON body is enough.
app.post("/webhooks/mercadopago", handleMercadoPagoWebhook);
app.get("/uploads/:filename", serveUpload);

// imageUploads is a non-secret capability flag so clients can hide upload controls.
app.get("/health", (_req, res) => {
  let imageUploads = false;
  try { imageUploads = imageStore().uploadsEnabled; } catch { /* misconfigured storage: report uploads as unavailable */ }
  res.json({ ok: true, imageUploads });
});
// /ready es público: comprueba la conexión a la base y que la base tenga aplicadas todas las
// migraciones de esta imagen (src/lib/migrationStatus.ts); el despliegue automático no le pasa
// tráfico a una revisión nueva hasta que responde {"ok":true}. Solo devuelve un booleano y un
// código, sin nombres de migraciones. Se guarda el resultado unos segundos para que una ráfaga
// de peticiones no gaste las pocas conexiones de la base (loyvanta_api admite 5). Las
// peticiones que llegan mientras se comprueba comparten la misma consulta.
export const READY_CACHE_MS = 5000;
let readyCache: { result: Readiness; at: number } | undefined;
let readyCheck: Promise<Readiness> | undefined;
export function resetReadyCache() {
  readyCache = undefined;
  readyCheck = undefined;
}
async function readiness(): Promise<Readiness> {
  if (readyCache && Date.now() - readyCache.at < READY_CACHE_MS) return readyCache.result;
  readyCheck ??= checkReadiness()
    .catch((): Readiness => ({ ok: false, code: "DATABASE_UNAVAILABLE" }))
    .then((result) => {
      readyCache = { result, at: Date.now() };
      readyCheck = undefined;
      return result;
    });
  return readyCheck;
}
app.get("/ready", async (_req, res) => {
  const result = await readiness();
  if (result.ok) res.json({ ok: true });
  else res.status(503).json({ ok: false, code: result.code });
});

app.use("/jobs", jobsRouter);
app.use("/public", publicLeadsRouter);
app.use("/public", publicPlazasRouter);
app.use("/auth", authRouter);
app.use("/wallet", walletRouter);
app.use("/coupons", couponsRouter);
app.use("/stores", storesRouter);
app.use("/points", pointsRouter);
app.use("/subscription", subscriptionRouter);
app.use("/member/elite", memberEliteRouter);
app.use("/member/account", memberAccountRouter);
app.use("/assistant", assistantRouter);

app.use("/admin/auth", adminAuthRouter);
app.use("/admin/plaza", adminPlazaRouter);
app.use("/admin/assistant", assistantAdminRouter);
app.use("/admin/fraud-alerts", adminFraudAlertsRouter);
app.use("/admin/elite", adminEliteRouter);
app.use("/admin/campaigns", adminCampaignsRouter);
app.use("/admin", adminRouter);

app.use("/retailer/auth", retailerAuthRouter);
app.use("/retailer/elite", retailerEliteRouter);
app.use("/retailer/promotions", retailerPromotionsRouter);
app.use("/retailer/campaigns", retailerCampaignsRouter);
app.use("/retailer", retailerRouter);

// Platform superadmin (own token audience; see docs/adr-multitenant.md).
app.use("/superadmin/auth", superadminAuthRouter);
app.use("/superadmin", superadminRouter);

/**
 * Whether the account behind the request's token still exists. Routes load the caller's own
 * account with findUniqueOrThrow; if it was deleted, that P2025 means the session is no longer valid.
 */
async function sessionAccountExists(req: AuthedRequest) {
  if (!req.userId) return true;
  const where = { id: req.userId };
  const select = { id: true };
  if (req.role === "retailer") return !!(await prisma.retailer.findUnique({ where, select }));
  if (req.role === "admin") return !!(await prisma.admin.findUnique({ where, select }));
  return !!(await prisma.user.findUnique({ where, select }));
}

app.use(async (err: any, req: AuthedRequest, res: Response, _next: NextFunction) => {
  // Body parser errors: an oversize body (express.json() caps it at 100 KB) or malformed JSON
  // is the client's fault, not a server failure.
  if (err?.type === "entity.too.large") return res.status(413).json({ error: "La solicitud es demasiado grande." });
  if (err?.type === "entity.parse.failed") return res.status(400).json({ error: "Solicitud no válida." });
  if (err instanceof ImageError) return res.status(err.status).json({ error: err.message });
  if (err instanceof multer.MulterError) return res.status(err.code === "LIMIT_FILE_SIZE" ? 413 : 400).json({ error: "Carga de imagen no válida" });
  if (err instanceof TenantScopeError) {
    // A route tried to read or write outside the caller's plaza: a bug, never the client's data.
    console.error(err);
    return res.status(500).json({ error: "Ocurrió un error en el servidor. Intenta de nuevo más tarde." });
  }
  if (err?.code === "P2025") {
    // Record not found. Only a missing caller account ends the session; anything else
    // (e.g. PATCH /admin/stores/:id with an unknown id) is a 404 and must not log the client out.
    try {
      if (!(await sessionAccountExists(req))) {
        return res.status(401).json({ error: "Tu sesión ya no es válida. Inicia sesión de nuevo." });
      }
      return res.status(404).json({ error: "No encontrado" });
    } catch (lookupErr) {
      console.error(lookupErr);
      return res.status(500).json({ error: "Ocurrió un error en el servidor. Intenta de nuevo más tarde." });
    }
  }
  console.error(err);
  res.status(500).json({ error: "Ocurrió un error en el servidor. Intenta de nuevo más tarde." });
});

export default app;
