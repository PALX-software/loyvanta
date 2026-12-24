import fs from "node:fs";
import path from "node:path";
import bcrypt from "bcryptjs";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import app from "../src/app";
import { prisma } from "../src/lib/prisma";
import { base32Decode, base32Encode, hotp, otpauthUri, totpAt, verifyTotp } from "../src/lib/totp";
import { temporaryPassword } from "../src/lib/passwords";
import { decryptTotpSecret, encryptTotpSecret } from "../src/lib/totpSecretBox";
import { signSuperAdminToken } from "../src/middleware/superadmin";
import { main as createSuperAdminCli } from "../scripts/superadmin-create";
import { main as resetSuperAdminCli } from "../scripts/superadmin-reset";
import { main as createPlazaCli } from "../scripts/plaza-create";
import { main as suspendPlazaCli } from "../scripts/plaza-suspend";
import { assertTargetDatabase } from "../scripts/cli";
import { api, bearer, createStore, registerUser, resetDb, TEST_PLAZA_ID } from "./helpers";

beforeEach(resetDb);
afterAll(() => prisma.$disconnect());

const SECRET = "JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP";
const silent = { out: () => {}, err: () => {} };

/** Superadmin ready to sign in (TOTP on, definitive password). */
async function readySuperAdmin(email = "op@test.com", password = "una-clave-larga-123") {
  const account = await prisma.superAdmin.create({
    data: { name: "Operación", email, passwordHash: await bcrypt.hash(password, 4), mustChangePassword: false, totpSecret: encryptTotpSecret(SECRET), totpEnabledAt: new Date() },
  });
  return { account, password };
}

async function superToken(email = "op@test.com") {
  const { password } = await readySuperAdmin(email);
  const res = await api().post("/superadmin/auth/login").send({ email, password, code: totpAt(SECRET) });
  expect(res.status).toBe(200);
  return res.body.token as string;
}

/** Audit rows, read with the test's superuser connection (the API role cannot read them). */
const auditRows = () => prisma.superAdminAuditLog.findMany({ orderBy: { createdAt: "asc" } });

describe("TOTP (RFC 6238 / RFC 4226)", () => {
  it("cumple los vectores de prueba del RFC 4226 (HOTP)", () => {
    const key = Buffer.from("12345678901234567890");
    const expected = ["755224", "287082", "359152", "969429", "338314", "254676", "287922", "162583", "399871", "520489"];
    expected.forEach((code, counter) => expect(hotp(key, counter)).toBe(code));
  });

  it("cumple los vectores de prueba del RFC 6238 (SHA-1, SHA-256, SHA-512, 8 dígitos)", () => {
    const keys = {
      sha1: base32Encode(Buffer.from("12345678901234567890")),
      sha256: base32Encode(Buffer.from("12345678901234567890123456789012")),
      sha512: base32Encode(Buffer.from("1234567890123456789012345678901234567890123456789012345678901234")),
    } as const;
    const vectors: [number, string, string, string][] = [
      [59, "94287082", "46119246", "90693936"],
      [1111111109, "07081804", "68084774", "25091201"],
      [1111111111, "14050471", "67062674", "99943326"],
      [1234567890, "89005924", "91819424", "93441116"],
      [2000000000, "69279037", "90698825", "38618901"],
      [20000000000, "65353130", "77737706", "47863826"],
    ];
    for (const [seconds, sha1, sha256, sha512] of vectors) {
      expect(totpAt(keys.sha1, seconds * 1000, 8, "sha1")).toBe(sha1);
      expect(totpAt(keys.sha256, seconds * 1000, 8, "sha256")).toBe(sha256);
      expect(totpAt(keys.sha512, seconds * 1000, 8, "sha512")).toBe(sha512);
    }
  });

  it("base32 de ida y vuelta, ventana de ±1 paso y formato del URI", () => {
    const bytes = Buffer.from("hola, mundo");
    expect(base32Decode(base32Encode(bytes))).toEqual(bytes);
    const now = 1_700_000_000_000;
    expect(verifyTotp(SECRET, totpAt(SECRET, now - 30_000), now)).not.toBeNull();
    expect(verifyTotp(SECRET, totpAt(SECRET, now - 90_000), now)).toBeNull();
    expect(verifyTotp(SECRET, "12345", now)).toBeNull();
    expect(verifyTotp(SECRET, "abcdef", now)).toBeNull();
    expect(otpauthUri("op@test.com", SECRET)).toBe(
      `otpauth://totp/Loyvanta%3Aop%40test.com?secret=${SECRET}&issuer=Loyvanta&algorithm=SHA1&digits=6&period=30`
    );
  });

  it("contraseñas temporales aleatorias sin caracteres ambiguos", () => {
    const a = temporaryPassword();
    expect(a).toMatch(/^[a-km-zA-HJ-NP-Z2-9]{20}$/);
    expect(temporaryPassword()).not.toBe(a);
  });
});

describe("inicio de sesión del superadministrador", () => {
  it("primer acceso: TOTP de una sola vez, contraseña nueva de 12+ y sesión completa", async () => {
    const { temporaryPassword: temp } = await createSuperAdminCli(["--email", "op@test.com", "--name", "Operación"], silent);
    const first = await api().post("/superadmin/auth/login").send({ email: "op@test.com", password: temp });
    expect(first.status).toBe(200);
    expect(first.body).toMatchObject({ setupRequired: true });
    expect(first.body.token).toBeUndefined();
    const setup = first.body.setupToken as string;

    // The setup token is not a session.
    expect((await api().get("/superadmin/plazas").set(bearer(setup))).status).toBe(401);

    const totp = await api().post("/superadmin/auth/setup/totp").set(bearer(setup));
    expect(totp.status).toBe(200);
    expect(totp.headers["cache-control"]).toBe("no-store");
    expect(totp.body.otpauthUri).toContain(`secret=${totp.body.secret}`);
    const secret = totp.body.secret as string;

    const weak = await api().post("/superadmin/auth/setup/complete").set(bearer(setup)).send({ code: totpAt(secret), newPassword: "corta" });
    expect(weak.status).toBe(400);
    const same = await api().post("/superadmin/auth/setup/complete").set(bearer(setup)).send({ code: totpAt(secret), newPassword: temp });
    expect(same.body.code).toBe("PASSWORD_UNCHANGED");
    const badCode = await api().post("/superadmin/auth/setup/complete").set(bearer(setup)).send({ code: "000000", newPassword: "una-clave-larga-123" });
    expect(badCode.body.code).toBe("TOTP_INVALID");

    // The secret is stored encrypted (AES-256-GCM), never in clear.
    const stored = (await prisma.superAdmin.findUniqueOrThrow({ where: { email: "op@test.com" } })).totpSecret as string;
    expect(stored).toMatch(/^v1:/);
    expect(stored).not.toContain(secret);
    expect(decryptTotpSecret(stored)).toBe(secret);

    // One code for both uses: computed twice, a new 30-second step in between would make the second one valid.
    const code = totpAt(secret);
    const done = await api().post("/superadmin/auth/setup/complete").set(bearer(setup)).send({ code, newPassword: "una-clave-larga-123" });
    expect(done.status).toBe(200);
    expect((await api().get("/superadmin/auth/me").set(bearer(done.body.token))).body).toMatchObject({ email: "op@test.com" });

    // The setup token stops working; the same code cannot be used again.
    expect((await api().post("/superadmin/auth/setup/totp").set(bearer(setup))).status).toBe(401);
    const replay = await api().post("/superadmin/auth/login").send({ email: "op@test.com", password: "una-clave-larga-123", code });
    expect(replay.status).toBe(401);
    expect(replay.body.code).toBe("TOTP_INVALID");
    expect((await api().post("/superadmin/auth/login").send({ email: "op@test.com", password: temp })).status).toBe(401);
    expect((await auditRows()).map((r) => r.action)).toEqual(["SETUP_COMPLETE"]);
  });

  it("pide el código TOTP y no enumera cuentas", async () => {
    const { password } = await readySuperAdmin();
    const noCode = await api().post("/superadmin/auth/login").send({ email: "op@test.com", password });
    expect(noCode.status).toBe(401);
    expect(noCode.body.code).toBe("TOTP_REQUIRED");
    const unknown = await api().post("/superadmin/auth/login").send({ email: "nadie@test.com", password });
    const wrong = await api().post("/superadmin/auth/login").send({ email: "op@test.com", password: "otra-clave-larga" });
    expect(unknown.status).toBe(401);
    expect(unknown.body).toEqual(wrong.body);
    const ok = await api().post("/superadmin/auth/login").send({ email: "op@test.com", password, code: totpAt(SECRET) });
    expect(ok.status).toBe(200);
    expect(ok.headers["cache-control"]).toBe("no-store");
  });

  it("pedir el código (TOTP_REQUIRED) no cuenta como intento fallido", async () => {
    const { password } = await readySuperAdmin();
    for (let i = 0; i < 8; i++) {
      expect((await api().post("/superadmin/auth/login").send({ email: "op@test.com", password })).body.code).toBe("TOTP_REQUIRED");
    }
    expect((await api().post("/superadmin/auth/login").send({ email: "op@test.com", password, code: totpAt(SECRET) })).status).toBe(200);
  });

  it("un secreto TOTP sin cifrar, alterado o de otra llave no sirve", async () => {
    const { password } = await readySuperAdmin();
    const login = () => api().post("/superadmin/auth/login").send({ email: "op@test.com", password, code: totpAt(SECRET) });
    await prisma.superAdmin.update({ where: { email: "op@test.com" }, data: { totpSecret: SECRET } });
    expect((await login()).body.code).toBe("TOTP_INVALID");
    // Flip one byte of the ciphertext (decoded, so base64 padding bits cannot hide the change).
    const [v, iv, tag, data] = encryptTotpSecret(SECRET).split(":");
    const bytes = Buffer.from(data, "base64url");
    bytes[0] ^= 1;
    const tampered = [v, iv, tag, bytes.toString("base64url")].join(":");
    await prisma.superAdmin.update({ where: { email: "op@test.com" }, data: { totpSecret: tampered } });
    expect((await login()).body.code).toBe("TOTP_INVALID");
    const otherKey = encryptTotpSecret(SECRET, { TOTP_ENCRYPTION_KEY: "x".repeat(40) } as NodeJS.ProcessEnv);
    await prisma.superAdmin.update({ where: { email: "op@test.com" }, data: { totpSecret: otherKey } });
    expect((await login()).body.code).toBe("TOTP_INVALID");
    expect(() => encryptTotpSecret(SECRET, { TOTP_ENCRYPTION_KEY: "corta" } as NodeJS.ProcessEnv)).toThrow(/32/);
    expect(() => encryptTotpSecret(SECRET, { NODE_ENV: "production", JWT_SECRET: "y".repeat(40) } as NodeJS.ProcessEnv)).toThrow(/TOTP_ENCRYPTION_KEY/);
  });

  it("los tokens emitidos antes de cambiar la contraseña dejan de servir", async () => {
    const token = await superToken();
    const row = await prisma.superAdmin.findUniqueOrThrow({ where: { email: "op@test.com" } });
    expect((await api().get("/superadmin/auth/me").set(bearer(token))).status).toBe(200);
    // Same second as the token's iat: compared in milliseconds, not by iat.
    await prisma.superAdmin.update({ where: { id: row.id }, data: { passwordChangedAt: new Date(row.passwordChangedAt.getTime() + 1) } });
    expect((await api().get("/superadmin/auth/me").set(bearer(token))).status).toBe(401);
    // A token without the password stamp is not accepted either.
    const jwt = await import("jsonwebtoken");
    const noStamp = jwt.default.sign({ sub: row.id, role: "superadmin" }, process.env.JWT_SECRET as string, { audience: "loyvanta-superadmin", expiresIn: "1h" });
    expect((await api().get("/superadmin/auth/me").set(bearer(noStamp))).status).toBe(401);
    const fresh = await prisma.superAdmin.findUniqueOrThrow({ where: { id: row.id } });
    expect((await api().get("/superadmin/auth/me").set(bearer(signSuperAdminToken(row.id, fresh.passwordChangedAt)))).status).toBe(200);
  });

  it("límite estricto: 5 fallos por correo bloquean incluso la contraseña correcta", async () => {
    const { password } = await readySuperAdmin();
    for (let i = 0; i < 5; i++) {
      expect((await api().post("/superadmin/auth/login").send({ email: "op@test.com", password: "mala-mala-mala" })).status).toBe(401);
    }
    expect((await api().post("/superadmin/auth/login").send({ email: "op@test.com", password, code: totpAt(SECRET) })).status).toBe(429);
  });

  it("los fallos de otra dirección no dejan fuera al dueño, y los códigos sí tienen un tope por cuenta", async () => {
    app.set("trust proxy", 1);
    try {
      const { password } = await readySuperAdmin();
      const login = (ip: string, body: object) => api().post("/superadmin/auth/login").set("X-Forwarded-For", ip).send({ email: "op@test.com", ...body });
      for (let i = 0; i < 6; i++) await login("203.0.113.1", { password: "mala-mala-mala" });
      expect((await login("203.0.113.1", { password, code: totpAt(SECRET) })).status).toBe(429);
      const code = totpAt(SECRET);
      const wrong = String((Number(code) + 1) % 1_000_000).padStart(6, "0");
      for (let i = 0; i < 5; i++) expect((await login(`198.51.100.${i}`, { password, code: wrong })).body.code).toBe("TOTP_INVALID");
      expect((await login("198.51.100.9", { password, code })).status).toBe(429);
    } finally {
      app.set("trust proxy", false);
    }
  });

  it("los tokens de plaza no sirven en /superadmin ni el de superadministrador en rutas de plaza", async () => {
    const { token: member } = await registerUser();
    expect((await api().get("/superadmin/plazas").set(bearer(member))).status).toBe(401);
    const token = await superToken();
    for (const path of ["/wallet", "/admin/metrics", "/retailer/me", "/admin/fraud-alerts"]) {
      expect((await api().get(path).set(bearer(token))).status, path).toBe(401);
    }
  });

  it("TOTP marcado como activo pero sin secreto: se vuelve a configurar (sin 409) y no da sesión", async () => {
    const token = await superToken();
    const password = "una-clave-larga-123";
    await prisma.superAdmin.update({ where: { email: "op@test.com" }, data: { totpSecret: null } });
    expect((await api().get("/superadmin/plazas").set(bearer(token))).status).toBe(401);
    const login = await api().post("/superadmin/auth/login").send({ email: "op@test.com", password });
    expect(login.body).toMatchObject({ setupRequired: true, totpConfigured: false, passwordChangeRequired: false });
    const totp = await api().post("/superadmin/auth/setup/totp").set(bearer(login.body.setupToken));
    expect(totp.status).toBe(200);
    expect((await prisma.superAdmin.findUniqueOrThrow({ where: { email: "op@test.com" } })).totpEnabledAt).toBeNull();
    const done = await api().post("/superadmin/auth/setup/complete").set(bearer(login.body.setupToken)).send({ code: totpAt(totp.body.secret) });
    expect(done.status).toBe(200);
    expect((await api().get("/superadmin/plazas").set(bearer(done.body.token))).status).toBe(200);
    // Once complete, the setup token cannot replace the active factor.
    expect((await api().post("/superadmin/auth/setup/totp").set(bearer(login.body.setupToken))).status).toBe(401);
  });

  it("una cuenta sin TOTP o con contraseña pendiente no tiene sesión aunque el token sea válido", async () => {
    const token = await superToken();
    await prisma.superAdmin.update({ where: { email: "op@test.com" }, data: { mustChangePassword: true } });
    expect((await api().get("/superadmin/plazas").set(bearer(token))).status).toBe(401);
  });
});

describe("rutas /superadmin", () => {
  it("crea, lista, edita, suspende y reactiva plazas, con bitácora en cada acción", async () => {
    const token = await superToken();
    const created = await api().post("/superadmin/plazas").set(bearer(token)).send({ slug: "plaza-norte", name: "Plaza Norte", city: "Monterrey" });
    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({ slug: "plaza-norte", status: "ACTIVE" });
    const plazaId = created.body.id as string;

    for (const bad of [{ slug: "Plaza Norte", name: "X1" }, { slug: "pn", name: "Plaza" }, { slug: "plaza-x", name: "Plaza", status: "SUSPENDED" }, { slug: "plaza-y", name: "Plaza", id: "z" }]) {
      expect((await api().post("/superadmin/plazas").set(bearer(token)).send(bad)).status).toBe(400);
    }
    expect((await api().post("/superadmin/plazas").set(bearer(token)).send({ slug: "plaza-norte", name: "Otra" })).status).toBe(409);

    const list = (await api().get("/superadmin/plazas").set(bearer(token))).body;
    expect(list.map((p: { slug: string }) => p.slug).sort()).toEqual(["plaza-norte", "plaza-test"]);
    expect(list.find((p: { slug: string }) => p.slug === "plaza-norte").counts).toEqual({ stores: 0, members: 0, admins: 0 });

    await api().patch(`/superadmin/plazas/${plazaId}`).set(bearer(token)).send({ name: "Plaza Norte MTY" }).expect(200);
    await api().patch(`/superadmin/plazas/${plazaId}`).set(bearer(token)).send({ status: "SUSPENDED" }).expect(200);
    await api().patch(`/superadmin/plazas/${plazaId}`).set(bearer(token)).send({ status: "ACTIVE" }).expect(200);
    expect((await api().patch(`/superadmin/plazas/${plazaId}`).set(bearer(token)).send({ slug: "otra" })).status).toBe(400);
    expect((await api().patch("/superadmin/plazas/no-existe").set(bearer(token)).send({ name: "X y" })).status).toBe(404);

    const rows = await auditRows();
    expect(rows.map((r) => r.action)).toEqual(["LOGIN", "PLAZA_CREATE", "PLAZA_UPDATE", "PLAZA_SUSPEND", "PLAZA_ACTIVATE"]);
    for (const row of rows.slice(1)) expect(row).toMatchObject({ plazaId, targetType: "Plaza", targetId: plazaId });
    for (const row of rows) expect(row.ipHash).toMatch(/^[0-9a-f]{64}$/);
  });

  it("da de alta administración y locatarios con contraseña temporal que se cambia al primer acceso", async () => {
    const token = await superToken();
    const admin = await api().post(`/superadmin/plazas/${TEST_PLAZA_ID}/admins`).set(bearer(token)).send({ name: "Gerencia", email: "gerencia@test.com" });
    expect(admin.status).toBe(201);
    expect(admin.headers["cache-control"]).toBe("no-store");
    const temp = admin.body.temporaryPassword as string;
    expect(temp).toHaveLength(20);
    expect(JSON.stringify(await prisma.admin.findUniqueOrThrow({ where: { email: "gerencia@test.com" } }))).not.toContain(temp);

    const login = await api().post("/admin/auth/login").send({ email: "gerencia@test.com", password: temp });
    expect(login.body.admin.mustChangePassword).toBe(true);
    const blocked = await api().get("/admin/metrics").set(bearer(login.body.token));
    expect(blocked.status).toBe(403);
    expect(blocked.body.code).toBe("PASSWORD_CHANGE_REQUIRED");
    expect((await api().post("/admin/auth/password").set(bearer(login.body.token)).send({ currentPassword: "mala", newPassword: "nueva-clave-1" })).body.code).toBe("WRONG_PASSWORD");
    expect((await api().post("/admin/auth/password").set(bearer(login.body.token)).send({ currentPassword: temp, newPassword: temp })).body.code).toBe("PASSWORD_UNCHANGED");
    const changed = await api().post("/admin/auth/password").set(bearer(login.body.token)).send({ currentPassword: temp, newPassword: "nueva-clave-1" });
    expect(changed.status).toBe(200);
    // The token obtained with the temporary password is revoked; the new one works.
    expect((await api().get("/admin/metrics").set(bearer(login.body.token))).status).toBe(401);
    expect((await api().get("/admin/metrics").set(bearer(changed.body.token))).status).toBe(200);

    const store = await api().post(`/superadmin/plazas/${TEST_PLAZA_ID}/stores`).set(bearer(token))
      .send({ name: "Zapatería Centro", category: "Moda", location: "Nivel 1", retailer: { name: "Dueña", email: "zapateria@test.com" } });
    expect(store.status).toBe(201);
    expect(store.body.store.plazaId).toBe(TEST_PLAZA_ID);
    const rLogin = await api().post("/retailer/auth/login").send({ email: "zapateria@test.com", password: store.body.temporaryPassword });
    expect(rLogin.body.retailer.mustChangePassword).toBe(true);
    expect((await api().get("/retailer/me").set(bearer(rLogin.body.token))).body.code).toBe("PASSWORD_CHANGE_REQUIRED");
    const rChanged = await api().post("/retailer/auth/password").set(bearer(rLogin.body.token)).send({ currentPassword: store.body.temporaryPassword, newPassword: "otra-clave-9" });
    expect(rChanged.status).toBe(200);
    expect((await api().get("/retailer/me").set(bearer(rLogin.body.token))).status).toBe(401);
    expect((await api().get("/retailer/me").set(bearer(rChanged.body.token))).status).toBe(200);

    expect((await api().post(`/superadmin/plazas/${TEST_PLAZA_ID}/admins`).set(bearer(token)).send({ name: "Otra", email: "gerencia@test.com" })).status).toBe(409);
    const dupStore = await api().post(`/superadmin/plazas/${TEST_PLAZA_ID}/stores`).set(bearer(token))
      .send({ name: "Duplicada", category: "Moda", retailer: { name: "X y", email: "zapateria@test.com" } });
    expect(dupStore.status).toBe(409);
    expect(await prisma.store.count({ where: { name: "Duplicada" } })).toBe(0);
    expect((await api().post("/superadmin/plazas/no-existe/admins").set(bearer(token)).send({ name: "Otra", email: "x@test.com" })).status).toBe(404);

    expect((await auditRows()).map((r) => r.action)).toEqual(["LOGIN", "ADMIN_CREATE", "STORE_CREATE"]);
  });

  it("genera una contraseña temporal nueva para administración y locatarios: obliga a cambiarla y cierra sesiones", async () => {
    const token = await superToken();
    const other = await prisma.plaza.create({ data: { slug: "plaza-otra", name: "Otra", status: "ACTIVE" } });
    const admin = await api().post(`/superadmin/plazas/${TEST_PLAZA_ID}/admins`).set(bearer(token)).send({ name: "Gerencia", email: "gerencia@test.com" });
    const first = await api().post("/admin/auth/login").send({ email: "gerencia@test.com", password: admin.body.temporaryPassword });
    const changed = await api().post("/admin/auth/password").set(bearer(first.body.token)).send({ currentPassword: admin.body.temporaryPassword, newPassword: "nueva-clave-1" });
    expect((await api().get("/admin/metrics").set(bearer(changed.body.token))).status).toBe(200);

    const adminId = admin.body.admin.id as string;
    // Only through the admin's own plaza.
    expect((await api().post(`/superadmin/plazas/${other.id}/admins/${adminId}/temporary-password`).set(bearer(token))).status).toBe(404);
    const reset = await api().post(`/superadmin/plazas/${TEST_PLAZA_ID}/admins/${adminId}/temporary-password`).set(bearer(token));
    expect(reset.status).toBe(200);
    expect(reset.headers["cache-control"]).toBe("no-store");
    expect(reset.body.temporaryPassword).toHaveLength(20);
    expect((await api().get("/admin/metrics").set(bearer(changed.body.token))).status).toBe(401);
    expect((await api().post("/admin/auth/login").send({ email: "gerencia@test.com", password: "nueva-clave-1" })).status).toBe(401);
    const again = await api().post("/admin/auth/login").send({ email: "gerencia@test.com", password: reset.body.temporaryPassword });
    expect(again.body.admin.mustChangePassword).toBe(true);

    const store = await api().post(`/superadmin/plazas/${TEST_PLAZA_ID}/stores`).set(bearer(token))
      .send({ name: "Zapatería", category: "Moda", retailer: { name: "Dueña", email: "zapateria@test.com" } });
    const rFirst = await api().post("/retailer/auth/login").send({ email: "zapateria@test.com", password: store.body.temporaryPassword });
    const storeId = store.body.store.id as string;
    expect((await api().post(`/superadmin/plazas/${other.id}/stores/${storeId}/temporary-password`).set(bearer(token))).status).toBe(404);
    const rReset = await api().post(`/superadmin/plazas/${TEST_PLAZA_ID}/stores/${storeId}/temporary-password`).set(bearer(token));
    expect(rReset.status).toBe(200);
    expect((await api().get("/retailer/me").set(bearer(rFirst.body.token))).status).toBe(401);
    const rAgain = await api().post("/retailer/auth/login").send({ email: "zapateria@test.com", password: rReset.body.temporaryPassword });
    expect(rAgain.body.retailer.mustChangePassword).toBe(true);
    const bare = await createStore({ name: "Sin cuenta" });
    expect((await api().post(`/superadmin/plazas/${TEST_PLAZA_ID}/stores/${bare.id}/temporary-password`).set(bearer(token))).status).toBe(404);

    const rows = await auditRows();
    expect(rows.map((r) => r.action)).toEqual(["LOGIN", "ADMIN_CREATE", "ADMIN_PASSWORD_RESET", "STORE_CREATE", "RETAILER_PASSWORD_RESET"]);
    expect(rows[2]).toMatchObject({ plazaId: TEST_PLAZA_ID, targetType: "Admin", targetId: adminId });
    expect(rows[4]).toMatchObject({ plazaId: TEST_PLAZA_ID, targetType: "Retailer", targetId: rAgain.body.retailer.id });
  });

  it("activa y desactiva locatarios solo de la plaza de la ruta", async () => {
    const token = await superToken();
    const other = await prisma.plaza.create({ data: { slug: "plaza-otra", name: "Otra", status: "ACTIVE" } });
    const store = await createStore();
    expect((await api().patch(`/superadmin/plazas/${other.id}/stores/${store.id}`).set(bearer(token)).send({ active: false })).status).toBe(404);
    expect((await prisma.store.findUniqueOrThrow({ where: { id: store.id } })).active).toBe(true);
    const off = await api().patch(`/superadmin/plazas/${TEST_PLAZA_ID}/stores/${store.id}`).set(bearer(token)).send({ active: false });
    expect(off.body).toMatchObject({ id: store.id, active: false });
    await api().patch(`/superadmin/plazas/${TEST_PLAZA_ID}/stores/${store.id}`).set(bearer(token)).send({ active: true }).expect(200);
    expect((await auditRows()).map((r) => r.action)).toEqual(["LOGIN", "STORE_DEACTIVATE", "STORE_ACTIVATE"]);
  });

  it("no ve datos personales de socios: solo conteos", async () => {
    const token = await superToken();
    await registerUser("socia.privada@test.com");
    const detail = await api().get(`/superadmin/plazas/${TEST_PLAZA_ID}`).set(bearer(token));
    expect(detail.status).toBe(200);
    expect(detail.body.counts.members).toBe(1);
    expect(JSON.stringify(detail.body)).not.toContain("socia.privada");
    expect(JSON.stringify((await api().get("/superadmin/plazas").set(bearer(token))).body)).not.toContain("socia.privada");
  });

  it("la bitácora solo se escribe con createMany (INSERT sin RETURNING) y nunca se lee ni cambia desde la API", () => {
    const root = path.resolve(__dirname, "../src");
    const offenders: string[] = [];
    const walk = (dir: string) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const file = path.join(dir, entry.name);
        if (entry.isDirectory()) walk(file);
        else if (file.endsWith(".ts")) {
          for (const match of fs.readFileSync(file, "utf8").matchAll(/superAdminAuditLog\.(\w+)/g)) {
            if (match[1] !== "createMany") offenders.push(`${path.relative(root, file)}: ${match[1]}`);
          }
          if (/"SuperAdminAuditLog"/.test(fs.readFileSync(file, "utf8"))) offenders.push(`${path.relative(root, file)}: SQL`);
        }
      }
    };
    walk(root);
    expect(offenders).toEqual([]);
    const setup = fs.readFileSync(path.resolve(__dirname, "../../infra/supabase/dedicated-setup.py"), "utf8");
    expect(setup).toContain('GRANTS["SuperAdminAuditLog"] = ("INSERT",)');
    // Superadmins are created only with the operator connection (CLI), never by the runtime.
    expect(setup).toContain('GRANTS["SuperAdmin"] = ("SELECT", "UPDATE")');
  });

  it("no existe alta de superadministradores por HTTP", async () => {
    const token = await superToken();
    for (const p of ["/superadmin/superadmins", "/superadmin/auth/register", "/superadmin/auth/signup"]) {
      expect((await api().post(p).set(bearer(token)).send({ email: "x@test.com", name: "X" })).status, p).toBe(404);
    }
    expect(await prisma.superAdmin.count()).toBe(1);
  });
});

describe("scripts de operador", () => {
  it("superadmin:create imprime la contraseña temporal una vez y no guarda texto plano", async () => {
    const lines: string[] = [];
    const { temporaryPassword: temp } = await createSuperAdminCli(["--email", "op@test.com", "--name", "Operación"], { out: (l) => lines.push(l), err: () => {} });
    expect(temp).toHaveLength(24);
    expect(lines.filter((l) => l.includes(temp))).toHaveLength(1);
    const row = await prisma.superAdmin.findUniqueOrThrow({ where: { email: "op@test.com" } });
    expect(row).toMatchObject({ mustChangePassword: true, totpEnabledAt: null });
    expect(JSON.stringify(row)).not.toContain(temp);
    await expect(createSuperAdminCli(["--email", "op@test.com", "--name", "Otra"], silent)).rejects.toThrow("Ya existe");
    await expect(createSuperAdminCli(["--email", "no-es-correo", "--name", "X"], silent)).rejects.toThrow("Uso:");
  });

  it("superadmin:reset da una contraseña temporal, borra el TOTP y cierra las sesiones", async () => {
    const token = await superToken();
    const lines: string[] = [];
    const { temporaryPassword: temp } = await resetSuperAdminCli(["--email", "op@test.com"], { out: (l) => lines.push(l), err: () => {} });
    expect(temp).toHaveLength(24);
    expect(lines.filter((l) => l.includes(temp))).toHaveLength(1);
    const row = await prisma.superAdmin.findUniqueOrThrow({ where: { email: "op@test.com" } });
    expect(row).toMatchObject({ mustChangePassword: true, totpSecret: null, totpEnabledAt: null, totpLastStep: null });
    expect(JSON.stringify(row)).not.toContain(temp);
    expect((await api().get("/superadmin/auth/me").set(bearer(token))).status).toBe(401);
    expect((await api().post("/superadmin/auth/login").send({ email: "op@test.com", password: "una-clave-larga-123" })).status).toBe(401);
    const login = await api().post("/superadmin/auth/login").send({ email: "op@test.com", password: temp });
    expect(login.body).toMatchObject({ setupRequired: true, totpConfigured: false, passwordChangeRequired: true });
    await expect(resetSuperAdminCli(["--email", "nadie@test.com"], silent)).rejects.toThrow("No existe");
    await expect(resetSuperAdminCli(["--email", "no-es-correo"], silent)).rejects.toThrow("Uso:");
  });

  it("plaza:create crea una plaza ACTIVE con su administración y plaza:suspend la suspende y reactiva", async () => {
    const result = await createPlazaCli(["--slug", "plaza-sur", "--name", "Plaza Sur", "--city", "Puebla", "--admin-email", "sur@test.com"], silent);
    expect(result.plaza).toMatchObject({ slug: "plaza-sur", status: "ACTIVE" });
    const login = await api().post("/admin/auth/login").send({ email: "sur@test.com", password: result.temporaryPassword });
    expect(login.body).toMatchObject({ admin: { mustChangePassword: true }, plaza: { slug: "plaza-sur" } });

    expect((await suspendPlazaCli(["--slug", "plaza-sur"], silent)).status).toBe("SUSPENDED");
    expect((await api().post("/admin/auth/login").send({ email: "sur@test.com", password: result.temporaryPassword })).body.code).toBe("PLAZA_SUSPENDED");
    expect((await suspendPlazaCli(["--slug", "plaza-sur", "--reactivate"], silent)).status).toBe("ACTIVE");
    await expect(suspendPlazaCli(["--slug", "no-existe"], silent)).rejects.toThrow("No existe");
    await expect(createPlazaCli(["--slug", "plaza-sur", "--name", "Repetida", "--admin-email", "otro@test.com"], silent)).rejects.toThrow("Ya existe");
    expect(await prisma.admin.count({ where: { email: "otro@test.com" } })).toBe(0);
  });

  it("se niegan a usar una base no local sin --production", () => {
    expect(() => assertTargetDatabase("postgresql://u:p@db.example.com:5432/x", false)).toThrow("--production");
    expect(assertTargetDatabase("postgresql://u:p@db.example.com:5432/x", true)).toEqual({ host: "db.example.com", local: false });
    expect(assertTargetDatabase("postgresql://u:p@127.0.0.1:5432/x", false).local).toBe(true);
    expect(() => assertTargetDatabase(undefined, false)).toThrow("DATABASE_URL");
  });
});
