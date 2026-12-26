// Patch Express before any router below is built, as app.ts does; layers created
// earlier would not forward async errors to the error handler.
import "express-async-errors";
import { Router } from "express";
import jwt from "jsonwebtoken";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "../src/lib/prisma";
import adminRouter from "../src/routes/admin";
import adminFraudAlertsRouter from "../src/routes/adminFraudAlerts";
import adminPlazaRouter from "../src/routes/adminPlaza";
import assistantRouter, { assistantAdminRouter } from "../src/routes/assistant";
import couponsRouter from "../src/routes/coupons";
import pointsRouter from "../src/routes/points";
import retailerRouter from "../src/routes/retailer";
import subscriptionRouter from "../src/routes/subscription";
import walletRouter from "../src/routes/wallet";
import memberAccountRouter from "../src/routes/memberAccount";
import memberEliteRouter from "../src/routes/memberElite";
import { adminEliteRouter, retailerEliteRouter } from "../src/routes/businessElite";
import adminCampaignsRouter from "../src/routes/adminCampaigns";
import retailerCampaignsRouter from "../src/routes/retailerCampaigns";
import retailerPromotionsRouter from "../src/routes/retailerPromotions";
import authRouter from "../src/routes/auth";
import adminAuthRouter from "../src/routes/adminAuth";
import retailerAuthRouter from "../src/routes/retailerAuth";
import superadminRouter from "../src/routes/superadmin";
import superadminAuthRouter from "../src/routes/superadminAuth";
import { signSuperAdminToken } from "../src/middleware/superadmin";
import { Role } from "../src/types";
import { api, bearer, createAdmin, createRetailer, createStore, registerUser, resetDb } from "./helpers";

type Method = "get" | "post" | "patch" | "put" | "delete";
type Access = Role | "any" | "superadmin";
type Actor = Role | "superadmin";

// Every protected router, the path it is mounted at in app.ts, and who may call it.
const mounts: { prefix: string; router: Router; access: Access }[] = [
  { prefix: "/admin", router: adminRouter, access: "admin" },
  { prefix: "/admin/plaza", router: adminPlazaRouter, access: "admin" },
  { prefix: "/admin/assistant", router: assistantAdminRouter, access: "admin" },
  { prefix: "/admin/fraud-alerts", router: adminFraudAlertsRouter, access: "admin" },
  { prefix: "/retailer", router: retailerRouter, access: "retailer" },
  { prefix: "/wallet", router: walletRouter, access: "user" },
  { prefix: "/coupons", router: couponsRouter, access: "user" },
  { prefix: "/points", router: pointsRouter, access: "user" },
  { prefix: "/subscription", router: subscriptionRouter, access: "user" },
  { prefix: "/member/elite", router: memberEliteRouter, access: "user" },
  { prefix: "/member/account", router: memberAccountRouter, access: "user" },
  { prefix: "/retailer/promotions", router: retailerPromotionsRouter, access: "retailer" },
  { prefix: "/retailer/campaigns", router: retailerCampaignsRouter, access: "retailer" },
  { prefix: "/admin/campaigns", router: adminCampaignsRouter, access: "admin" },
  { prefix: "/retailer/elite", router: retailerEliteRouter, access: "retailer" },
  { prefix: "/admin/elite", router: adminEliteRouter, access: "admin" },
  // Platform superadmin: its own token audience. Plaza tokens get 401 there and a superadmin
  // token gets 401 on every plaza route (it is not a plaza session at all).
  { prefix: "/superadmin", router: superadminRouter, access: "superadmin" },
  // The assistant answers members, retailers and admins, each with their own tools.
  { prefix: "/assistant", router: assistantRouter, access: "any" },
];

// Routes of the auth routers that need a session (login itself is public).
const authMounts: { prefix: string; router: Router; access: Access; only: string[] }[] = [
  { prefix: "/auth", router: authRouter, access: "user", only: ["/password"] },
  { prefix: "/admin/auth", router: adminAuthRouter, access: "admin", only: ["/password"] },
  { prefix: "/retailer/auth", router: retailerAuthRouter, access: "retailer", only: ["/password"] },
  { prefix: "/superadmin/auth", router: superadminAuthRouter, access: "superadmin", only: ["/me"] },
];

// Read the routes straight from the routers, so a new route is covered automatically.
const routes = [...mounts.map((m) => ({ ...m, only: null as string[] | null })), ...authMounts].flatMap(({ prefix, router, access, only }) =>
  (router.stack as { route?: { path: string; methods: Record<string, boolean> } }[])
    .filter((layer) => layer.route && (!only || only.includes(layer.route.path)))
    .flatMap((layer) =>
      Object.keys(layer.route!.methods).map((method) => ({
        method: method as Method,
        path: prefix + layer.route!.path.replace(/:(\w+)/g, "x$1"),
        access,
      }))
    )
);

const roles: Actor[] = ["user", "retailer", "admin", "superadmin"];
const tokens = {} as Record<Actor, string>;

beforeAll(async () => {
  await resetDb();
  tokens.user = (await registerUser("matrix@test.com")).token;
  const store = await createStore();
  tokens.retailer = await createRetailer(store.id, "matrix-shop@test.com");
  tokens.admin = await createAdmin("matrix-admin@test.com");
  const superAdmin = await prisma.superAdmin.create({
    data: { name: "Op", email: "matrix-super@test.com", passwordHash: "x", mustChangePassword: false, totpSecret: "JBSWY3DPEHPK3PXP", totpEnabledAt: new Date() },
  });
  tokens.superadmin = signSuperAdminToken(superAdmin.id, superAdmin.passwordChangedAt);
});
afterAll(async () => {
  await resetDb();
  await prisma.$disconnect();
});

describe("role matrix for protected routes", () => {
  it("discovers every protected route", () => {
    const list = routes.map((r) => `${r.method.toUpperCase()} ${r.path}`);
    // Spot-check a route from each router so a broken introspection cannot pass silently.
    expect(list).toEqual(expect.arrayContaining([
      "PATCH /admin/stores/xid",
      "PATCH /admin/plaza/",
      "GET /admin/assistant/metrics",
      "GET /admin/fraud-alerts/",
      "PATCH /admin/fraud-alerts/xid",
      "POST /retailer/points/award",
      "POST /wallet/rewards/xcouponId/claim",
      "POST /coupons/xuserCouponId/code",
      "POST /retailer/coupons/redeem",
      "POST /points/checkin",
      "POST /subscription/checkout",
      "POST /assistant/chat",
      "GET /superadmin/plazas",
      "POST /superadmin/plazas/xplazaId/stores",
      "POST /admin/auth/password",
      "GET /member/elite/",
    ]));
    expect(list).not.toContain("POST /points/scan");
    expect(routes.length).toBeGreaterThanOrEqual(25);
  });

  describe.each(routes)("$method $path", ({ method, path, access }) => {
    it("answers 401 without a token or with an invalid one", async () => {
      expect((await api()[method](path)).status).toBe(401);
      expect((await api()[method](path).set(bearer("not-a-jwt"))).status).toBe(401);
      const forged = jwt.sign({ sub: "x", role: access === "any" ? "admin" : access }, "wrong-secret");
      expect((await api()[method](path).set(bearer(forged))).status).toBe(401);
    });

    for (const role of roles) {
      // "any" means any plaza role (member, retailer, admin), never the superadmin.
      const allowed = access === role || (access === "any" && role !== "superadmin");
      it(`${allowed ? "lets" : "refuses"} a ${role} token${allowed ? " past the role check" : " with 403"}`, async () => {
        const res = await api()[method](path).set(bearer(tokens[role])).send({});
        if (allowed) {
          expect([401, 403]).not.toContain(res.status);
        } else {
          // Across token families (plaza vs superadmin) the token is simply not valid: 401.
          expect(res.status).toBe(role === "superadmin" || access === "superadmin" ? 401 : 403);
        }
      });
    }
  });

  it("no refused call changed any balance or ledger", async () => {
    expect(await prisma.pointsTransaction.count()).toBe(0);
    // No refused superadmin call created a plaza or account.
    expect(await prisma.plaza.count()).toBe(1);
    expect((await prisma.user.findMany({ select: { points: true } })).every((u) => u.points === 0)).toBe(true);
  });
});
