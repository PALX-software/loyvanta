import bcrypt from "bcryptjs";
import request from "supertest";
import app from "../src/app";
import { resetAuthRateLimits } from "../src/lib/authRateLimit";
import { prisma } from "../src/lib/prisma";

export const api = () => request(app);

export async function resetDb() {
  resetAuthRateLimits();
  const tables = await prisma.$queryRaw<{ tablename: string }[]>`
    SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'`;
  if (tables.length === 0) return;
  const list = tables.map((t) => `"public"."${t.tablename}"`).join(", ");
  await prisma.$executeRawUnsafe(`TRUNCATE TABLE ${list} CASCADE`);
}

export async function registerUser(email = "ana@test.com") {
  const res = await api().post("/auth/register").send({ name: "Ana", email, password: "secret123" });
  return { token: res.body.token as string, userId: res.body.user.id as string };
}

export async function createStore(overrides: Partial<{ latitude: number; longitude: number; pointsPerUnit: number }> = {}) {
  return prisma.store.create({
    data: { name: "Tienda Test", category: "Moda", latitude: 19.44, longitude: -99.2, ...overrides },
  });
}

export async function createRetailer(storeId: string, email = "shop@test.com") {
  await prisma.retailer.create({
    data: { name: "Shop", email, passwordHash: await bcrypt.hash("secret123", 4), storeId },
  });
  const res = await api().post("/retailer/auth/login").send({ email, password: "secret123" });
  return res.body.token as string;
}

export async function createAdmin(email = "admin@test.com") {
  await prisma.admin.create({ data: { name: "Admin", email, passwordHash: await bcrypt.hash("secret123", 4) } });
  const res = await api().post("/admin/auth/login").send({ email, password: "secret123" });
  return res.body.token as string;
}

export const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });
