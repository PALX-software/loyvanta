import { defineConfig, devices } from "@playwright/test";
import { E2E_API_URL, E2E_DATABASE_URL, E2E_WEB_URL } from "./e2e/env";

// End-to-end tests for the web portals. They protect the flows (login, points,
// purchases, rewards, permissions), not the looks: selectors use roles, labels,
// visible Spanish text or data-testid only, never CSS classes.
//
// The API runs against an isolated database (loyvanta_e2e) that is migrated and
// reseeded with the demo data on every run. Tests share that database, so they
// run one at a time in a fixed order.
const apiPort = new URL(E2E_API_URL).port;
const webPort = new URL(E2E_WEB_URL).port;

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: false,
  workers: 1,
  forbidOnly: !!process.env.CI,
  retries: 0,
  timeout: 30_000,
  expect: { timeout: 10_000 },
  reporter: process.env.CI ? [["list"], ["html", { open: "never" }]] : "list",
  use: {
    baseURL: E2E_WEB_URL,
    locale: "es-MX",
    timezoneId: "America/Mexico_City",
    trace: "off",
    ...devices["Desktop Chrome"],
    viewport: { width: 1280, height: 800 },
  },
  projects: [{ name: "chromium" }],
  webServer: [
    {
      // Migrate and reseed the isolated database, then start the API.
      command: "npx prisma migrate deploy && npx tsx prisma/seed.ts && npx tsx src/index.ts",
      cwd: "../server",
      url: `${E2E_API_URL}/health`,
      reuseExistingServer: false,
      timeout: 120_000,
      stdout: "pipe",
      env: {
        DATABASE_URL: E2E_DATABASE_URL,
        LOYVANTA_E2E: "1",
        PORT: apiPort,
        JWT_SECRET: "e2e-only-secret-not-used-anywhere-else",
        CLIENT_URL: E2E_WEB_URL,
        IMAGE_STORAGE: "local",
        NODE_ENV: "development",
        // Empty values win over server/.env, so the suite never uses real keys.
        ANTHROPIC_API_KEY: "",
        STRIPE_SECRET_KEY: "",
        STRIPE_WEBHOOK_SECRET: "",
        MERCADOPAGO_ACCESS_TOKEN: "",
        MERCADOPAGO_WEBHOOK_SECRET: "",
        BUSINESS_BILLING: "off",
        // El aviso para socios publicado, para probar el registro (web/app/lib/memberNotice.ts).
        MEMBER_NOTICE_VERSION: "2026-12-24",
        // The seed and the API derive the same development key from JWT_SECRET.
        TOTP_ENCRYPTION_KEY: "",
      },
    },
    {
      command: process.env.E2E_SKIP_BUILD
        ? `npx next start --port ${webPort}`
        : `npx next build && npx next start --port ${webPort}`,
      url: E2E_WEB_URL,
      reuseExistingServer: false,
      timeout: 300_000,
      stdout: "pipe",
      env: { NEXT_PUBLIC_API_URL: E2E_API_URL, NEXT_TELEMETRY_DISABLED: "1" },
    },
  ],
});
