import cors from "cors";
import "dotenv/config";
import express, { NextFunction, Request, Response } from "express";
import "express-async-errors";
import path from "path";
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

const app = express();

app.use(cors());
// Stripe requires the raw body to verify webhook signatures, so this route
// must be registered before the global express.json() body parser.
app.post("/subscription/webhook", express.raw({ type: "application/json" }), handleStripeWebhook);

app.use(express.json());
app.use("/uploads", express.static(path.join(__dirname, "..", "uploads")));

app.get("/health", (_req, res) => res.json({ ok: true }));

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
  console.error(err);
  if (err?.code === "P2025") {
    return res.status(401).json({ error: "Session no longer valid, please log in again" });
  }
  res.status(500).json({ error: "Internal server error" });
});

export default app;
