import { execSync } from "child_process";
import { assertLocalDatabaseUrl } from "../src/lib/databaseSafety";

// Tests run against a separate database so they never touch dev data.
process.env.DATABASE_URL =
  process.env.TEST_DATABASE_URL ?? "postgresql://loyvanta:loyvanta@localhost:5432/loyvanta_test?schema=public";
assertLocalDatabaseUrl(process.env.DATABASE_URL, "loyvanta_test");
process.env.JWT_SECRET ??= "test-secret";
delete process.env.STRIPE_SECRET_KEY;
delete process.env.MERCADOPAGO_ACCESS_TOKEN;
delete process.env.MERCADOPAGO_WEBHOOK_SECRET;
delete process.env.BUSINESS_BILLING;
process.env.IMAGE_STORAGE = "local";

execSync("npx prisma migrate deploy", { stdio: "ignore", env: process.env });
