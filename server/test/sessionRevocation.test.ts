import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { Request } from "express";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { prisma } from "../src/lib/prisma";
import { plazaSlugOf } from "../src/lib/authRateLimit";
import { PLAZA_AUDIENCE, signAuthToken } from "../src/middleware/auth";
import { api, bearer, createAdmin, createPlaza, createRetailer, createStore, registerUser, resetDb, TEST_PLAZA_ID, TEST_PLAZA_SLUG } from "./helpers";

beforeEach(resetDb);
afterAll(() => prisma.$disconnect());

describe("revocación de sesiones al cambiar la contraseña", () => {
  it("el token obtenido con la contraseña temporal deja de servir tras el cambio (administración)", async () => {
    await prisma.admin.create({
      data: { plazaId: TEST_PLAZA_ID, name: "Admin", email: "nuevo@test.com", passwordHash: await bcrypt.hash("temporal-1", 4), mustChangePassword: true },
    });
    const first = await api().post("/admin/auth/login").send({ email: "nuevo@test.com", password: "temporal-1" });
    // A second device signed in with the same temporary password.
    const other = await api().post("/admin/auth/login").send({ email: "nuevo@test.com", password: "temporal-1" });
    const changed = await api().post("/admin/auth/password").set(bearer(first.body.token)).send({ currentPassword: "temporal-1", newPassword: "definitiva-1" });
    expect(changed.status).toBe(200);
    expect(changed.body.token).toEqual(expect.any(String));
    for (const token of [first.body.token, other.body.token]) {
      expect((await api().get("/admin/metrics").set(bearer(token))).status).toBe(401);
      expect((await api().post("/admin/auth/password").set(bearer(token)).send({ currentPassword: "definitiva-1", newPassword: "otra-clave-1" })).status).toBe(401);
    }
    expect((await api().get("/admin/metrics").set(bearer(changed.body.token))).status).toBe(200);
  });

  it("compara en milisegundos: un cambio dentro del mismo segundo del token también lo revoca", async () => {
    const token = await createAdmin();
    const admin = await prisma.admin.findUniqueOrThrow({ where: { email: "admin@test.com" } });
    const payload = jwt.decode(token) as { iat: number; pwd: number };
    expect(payload.pwd).toBe(admin.passwordChangedAt.getTime());
    await prisma.admin.update({ where: { id: admin.id }, data: { passwordChangedAt: new Date(payload.iat * 1000 + 1) } });
    expect((await api().get("/admin/metrics").set(bearer(token))).status).toBe(401);
  });

  it("rechaza tokens sin la marca de contraseña (emitidos antes de este cambio)", async () => {
    const { token, userId } = await registerUser();
    expect((await api().get("/wallet").set(bearer(token))).status).toBe(200);
    const legacy = jwt.sign({ sub: userId, role: "user", plazaId: TEST_PLAZA_ID }, process.env.JWT_SECRET as string, { audience: PLAZA_AUDIENCE, expiresIn: "1h" });
    expect((await api().get("/wallet").set(bearer(legacy))).status).toBe(401);
    const wrongStamp = signAuthToken(userId, "user", TEST_PLAZA_ID, new Date(0));
    expect((await api().get("/wallet").set(bearer(wrongStamp))).status).toBe(401);
  });

  it("el cambio de contraseña del locatario también revoca y devuelve un token nuevo", async () => {
    const store = await createStore();
    const token = await createRetailer(store.id);
    const changed = await api().post("/retailer/auth/password").set(bearer(token)).send({ currentPassword: "secret123", newPassword: "nueva-clave-1" });
    expect(changed.status).toBe(200);
    expect((await api().get("/retailer/me").set(bearer(token))).status).toBe(401);
    expect((await api().get("/retailer/me").set(bearer(changed.body.token))).status).toBe(200);
  });
});

describe("límite de intentos al cambiar la contraseña", () => {
  it("10 intentos por cuenta cada 15 minutos en administración y locatarios; otras cuentas no se ven afectadas", async () => {
    const adminToken = await createAdmin();
    const store = await createStore();
    const retailerToken = await createRetailer(store.id);
    for (const [path, token] of [["/admin/auth/password", adminToken], ["/retailer/auth/password", retailerToken]] as const) {
      for (let i = 0; i < 10; i++) {
        expect((await api().post(path).set(bearer(token)).send({ currentPassword: "mala", newPassword: "nueva-clave-1" })).body.code).toBe("WRONG_PASSWORD");
      }
      const blocked = await api().post(path).set(bearer(token)).send({ currentPassword: "secret123", newPassword: "nueva-clave-1" });
      expect(blocked.status).toBe(429);
      expect(blocked.body.code).toBe("TOO_MANY_ATTEMPTS");
    }
    const otherAdmin = await createAdmin("otra@test.com");
    expect((await api().post("/admin/auth/password").set(bearer(otherAdmin)).send({ currentPassword: "secret123", newPassword: "nueva-clave-1" })).status).toBe(200);
  });
});

describe("identificador de plaza en el inicio de sesión de socios", () => {
  it("plazaSlugOf recorta espacios igual que slugSchema y descarta valores no válidos", () => {
    const of = (plazaSlug: unknown) => plazaSlugOf({ body: { plazaSlug } } as Request);
    expect(of(" plaza-a ")).toBe("plaza-a");
    expect(of("plaza-a\n")).toBe("plaza-a");
    expect(of("Plaza A")).toBe("");
    expect(of(42)).toBe("");
  });

  it("los fallos con «plaza-test» y « plaza-test » comparten el contador del correo", async () => {
    process.env.LOGIN_MAX_FAILURES_PER_EMAIL = "2";
    try {
      await registerUser();
      const tryLogin = (plazaSlug: string, password: string) => api().post("/auth/login").send({ plazaSlug, email: "ana@test.com", password });
      expect((await tryLogin(TEST_PLAZA_SLUG, "mala")).status).toBe(401);
      expect((await tryLogin(` ${TEST_PLAZA_SLUG} `, "mala")).status).toBe(401);
      expect((await tryLogin(TEST_PLAZA_SLUG, "secret123")).status).toBe(429);
    } finally {
      delete process.env.LOGIN_MAX_FAILURES_PER_EMAIL;
    }
  });

  it("una app sin selector de plaza recibe PLAZA_REQUIRED con un mensaje para actualizar", async () => {
    await registerUser();
    for (const path of ["/auth/login", "/auth/register"]) {
      const res = await api().post(path).send({ name: "Ana", email: "ana@test.com", password: "secret123" });
      expect(res.status, path).toBe(400);
      expect(res.body, path).toEqual({ error: "Actualiza la app para elegir tu plaza.", code: "PLAZA_REQUIRED" });
    }
    // A malformed slug is a validation error, not PLAZA_REQUIRED.
    expect((await api().post("/auth/login").send({ plazaSlug: "X", email: "ana@test.com", password: "secret123" })).body.code).not.toBe("PLAZA_REQUIRED");
  });

  it("plaza suspendida: 403 PLAZA_SUSPENDED sin revelar cuentas; en borrador o inexistente: 401 genérico", async () => {
    await createPlaza("plaza-cerrada", "SUSPENDED");
    await createPlaza("plaza-borrador", "DRAFT");
    const suspended = await api().post("/auth/login").send({ plazaSlug: "plaza-cerrada", email: "nadie@test.com", password: "secret123" });
    expect(suspended.status).toBe(403);
    expect(suspended.body.code).toBe("PLAZA_SUSPENDED");
    const draft = await api().post("/auth/login").send({ plazaSlug: "plaza-borrador", email: "nadie@test.com", password: "secret123" });
    const unknown = await api().post("/auth/login").send({ plazaSlug: "plaza-fantasma", email: "nadie@test.com", password: "secret123" });
    expect(draft.status).toBe(401);
    expect(draft.body).toEqual(unknown.body);
  });
});
