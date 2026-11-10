import { execSync } from "child_process";

// Tests run against a separate database so they never touch dev data.
process.env.DATABASE_URL =
  process.env.TEST_DATABASE_URL ?? "postgresql://elevva:elevva@localhost:5432/elevva_test?schema=public";
process.env.JWT_SECRET ??= "test-secret";
delete process.env.STRIPE_SECRET_KEY;

execSync("npx prisma migrate deploy", { stdio: "ignore", env: process.env });
