import bcrypt from "bcryptjs";
import request from "supertest";
import app from "../src/app";
import { resetAuthRateLimits } from "../src/lib/authRateLimit";
import { prisma } from "../src/lib/prisma";

export const api = () => request(app);

// Every test starts with one ACTIVE plaza; helpers create accounts in it unless told otherwise.
export const TEST_PLAZA_ID = "plaza_test";
export const TEST_PLAZA_SLUG = "plaza-test";

export async function resetDb() {
  resetAuthRateLimits();
  const tables = await prisma.$queryRaw<{ tablename: string }[]>`
    SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'`;
  if (tables.length > 0) {
    const list = tables.map((t) => `"public"."${t.tablename}"`).join(", ");
    await prisma.$executeRawUnsafe(`TRUNCATE TABLE ${list} CASCADE`);
  }
  await prisma.plaza.create({ data: { id: TEST_PLAZA_ID, slug: TEST_PLAZA_SLUG, name: "Plaza de pruebas", status: "ACTIVE" } });
}

/** Another plaza (ACTIVE unless told otherwise). */
export async function createPlaza(slug: string, status: "DRAFT" | "ACTIVE" | "SUSPENDED" = "ACTIVE") {
  return prisma.plaza.create({ data: { slug, name: `Plaza ${slug}`, status } });
}

export async function registerUser(email = "ana@test.com", plazaSlug = TEST_PLAZA_SLUG) {
  const res = await api().post("/auth/register").send({ plazaSlug, name: "Ana", email, password: "secret123" });
  return { token: res.body.token as string, userId: res.body.user.id as string };
}

export async function createStore(
  overrides: Partial<{ latitude: number; longitude: number; pointsPerUnit: number; plazaId: string; name: string }> = {}
) {
  return prisma.store.create({
    data: { plazaId: TEST_PLAZA_ID, name: "Tienda Test", category: "Moda", latitude: 19.44, longitude: -99.2, ...overrides },
  });
}

export async function createRetailer(storeId: string, email = "shop@test.com") {
  await prisma.retailer.create({
    data: { name: "Shop", email, passwordHash: await bcrypt.hash("secret123", 4), storeId },
  });
  const res = await api().post("/retailer/auth/login").send({ email, password: "secret123" });
  return res.body.token as string;
}

/** The member shows the coupon's code and the store reads it. Returns the store's answer. */
export async function redeemCoupon(memberToken: string, userCouponId: string, retailerToken: string) {
  const { body } = await api().post(`/coupons/${userCouponId}/code`).set(bearer(memberToken)).expect(200);
  return api().post("/retailer/coupons/redeem").set(bearer(retailerToken)).send({ code: body.code });
}

export async function createAdmin(email = "admin@test.com", plazaId = TEST_PLAZA_ID) {
  await prisma.admin.create({ data: { plazaId, name: "Admin", email, passwordHash: await bcrypt.hash("secret123", 4) } });
  const res = await api().post("/admin/auth/login").send({ email, password: "secret123" });
  return res.body.token as string;
}

export const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });
