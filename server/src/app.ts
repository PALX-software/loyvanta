import cors from "cors";
import "dotenv/config";
import express, { NextFunction, Request, Response } from "express";
import "express-async-errors";
import multer from "multer";
import { serveUpload } from "./lib/upload";
import { ImageError } from "./lib/imageStorage";
import adminRouter from "./routes/admin";
import assistantRouter, { assistantAdminRouter } from "./routes/assistant";
import adminAuthRouter from "./routes/adminAuth";
import adminPlazaRouter from "./routes/adminPlaza";
import authRouter from "./routes/auth";
import couponsRouter from "./routes/coupons";
import pointsRouter from "./routes/points";
import retailerRouter from "./routes/retailer";
import retailerAuthRouter from "./routes/retailerAuth";
import storesRouter from "./routes/stores";
import subscriptionRouter from "./routes/subscription";
import { handleStripeWebhook } from "./routes/subscriptionWebhook";
import walletRouter from "./routes/wallet";
import { allowedOrigins } from "./lib/productionConfig";
import { prisma } from "./lib/prisma";

const app = express();

// In production the API runs behind Render's proxy; trust that single hop so req.ip
// is the client's address (used by the login rate limits), not the proxy's.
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
app.get("/uploads/:filename", serveUpload);

app.get("/health", (_req, res) => res.json({ ok: true }));
app.get("/ready", async (_req, res) => {
  try {
    await prisma.user.findFirst({ select: { id: true } });
    res.json({ ok: true });
  } catch {
    res.status(503).json({ ok: false });
  }
});

app.use("/auth", authRouter);
app.use("/wallet", walletRouter);
app.use("/coupons", couponsRouter);
app.use("/stores", storesRouter);
app.use("/points", pointsRouter);
app.use("/subscription", subscriptionRouter);
app.use("/assistant", assistantRouter);

app.use("/admin/auth", adminAuthRouter);
app.use("/admin/plaza", adminPlazaRouter);
app.use("/admin/assistant", assistantAdminRouter);
app.use("/admin", adminRouter);

app.use("/retailer/auth", retailerAuthRouter);
app.use("/retailer", retailerRouter);

app.use((err: any, _req: Request, res: Response, _next: NextFunction) => {
  if (err instanceof ImageError) return res.status(err.status).json({ error: err.message });
  if (err instanceof multer.MulterError) return res.status(err.code === "LIMIT_FILE_SIZE" ? 413 : 400).json({ error: "Carga de imagen no válida" });
  console.error(err);
  if (err?.code === "P2025") {
    return res.status(401).json({ error: "Session no longer valid, please log in again" });
  }
  res.status(500).json({ error: "Internal server error" });
});

export default app;
