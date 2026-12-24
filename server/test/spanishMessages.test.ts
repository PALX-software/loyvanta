import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { prisma } from "../src/lib/prisma";
import { api, bearer, createAdmin, createRetailer, createStore, redeemCoupon, registerUser, resetDb, TEST_PLAZA_ID, TEST_PLAZA_SLUG } from "./helpers";

beforeEach(resetDb);
afterAll(() => prisma.$disconnect());

// Los clientes muestran el campo `error` tal cual: debe estar en español.
// Cuando un cliente necesita distinguir el caso, se apoya en `code`, no en el texto.
describe("mensajes de error de la API en español", () => {
  it("credenciales incorrectas en los tres portales", async () => {
    await registerUser("ana@test.com");
    const store = await createStore();
    await createRetailer(store.id, "shop@test.com");
    await createAdmin("admin@test.com");
    for (const [path, email] of [["/auth/login", "ana@test.com"], ["/retailer/auth/login", "shop@test.com"], ["/admin/auth/login", "admin@test.com"]]) {
      const res = await api().post(path).send({ plazaSlug: TEST_PLAZA_SLUG, email, password: "incorrecta" });
      expect(res.status, path).toBe(401);
      expect(res.body.error, path).toBe("Correo o contraseña incorrectos.");
    }
  });

  it("datos inválidos: `error` es texto en español y `details` conserva el detalle de zod", async () => {
    const res = await api().post("/auth/register").send({ plazaSlug: TEST_PLAZA_SLUG, name: "A", email: "no-es-correo", password: "1" });
    expect(res.status).toBe(400);
    expect(res.body.error).toBe("Revisa estos datos: nombre, correo, contraseña.");
    expect(res.body.code).toBe("VALIDATION_ERROR");
    expect(Object.keys(res.body.details.fieldErrors).sort()).toEqual(["email", "name", "password"]);
    expect(Array.isArray(res.body.details.formErrors)).toBe(true);

    const login = await api().post("/auth/login").send({ plazaSlug: TEST_PLAZA_SLUG, email: "ana@test.com" });
    expect(login.status).toBe(400);
    expect(login.body.error).toBe("Revisa este dato: contraseña.");

    const { token } = await registerUser("ana@test.com");
    const checkin = await api().post("/points/checkin").set(bearer(token)).send({});
    expect(checkin.status).toBe(400);
    expect(typeof checkin.body.error).toBe("string");
    expect(checkin.body.error).toBe("Revisa este dato: ubicación.");
  });

  it("correo ya registrado", async () => {
    await registerUser("ana@test.com");
    const res = await api().post("/auth/register").send({ plazaSlug: TEST_PLAZA_SLUG, name: "Ana", email: "ana@test.com", password: "secret123" });
    expect(res.status).toBe(409);
    expect(res.body.error).toBe("Ese correo ya está registrado en esta plaza.");
  });

  it("sesión ausente o de otro rol: texto en español y código FORBIDDEN para el rol", async () => {
    const missing = await api().get("/wallet");
    expect(missing.status).toBe(401);
    expect(missing.body.error).toBe("Tu sesión no es válida o ya venció. Inicia sesión de nuevo.");

    const { token } = await registerUser("ana@test.com");
    const wrongRole = await api().get("/admin/metrics").set(bearer(token));
    expect(wrongRole.status).toBe(403);
    expect(wrongRole.body).toEqual({ error: "No tienes permiso para realizar esta acción.", code: "FORBIDDEN" });
  });

  it("cupón vencido, inexistente o ya usado", async () => {
    const { token, userId } = await registerUser("ana@test.com");
    const coupon = (expiresAt: Date) =>
      prisma.coupon.create({ data: { plazaId: TEST_PLAZA_ID, title: "10% de descuento", description: "Descuento", type: "DISCOUNT", value: "10%", expiresAt } });
    const expired = await prisma.userCoupon.create({ data: { plazaId: TEST_PLAZA_ID, userId, couponId: (await coupon(new Date(Date.now() - 1000))).id } });
    const res = await api().post(`/coupons/${expired.id}/code`).set(bearer(token));
    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error: "Este cupón ya venció.", code: "COUPON_EXPIRED" });

    const notFound = await api().post("/coupons/no-existe/code").set(bearer(token));
    expect(notFound.status).toBe(404);
    expect(notFound.body.error).toBe("Cupón no encontrado");

    const valid = await prisma.userCoupon.create({ data: { plazaId: TEST_PLAZA_ID, userId, couponId: (await coupon(new Date(Date.now() + 86_400_000))).id } });
    expect((await redeemCoupon(token, valid.id, await createRetailer((await createStore()).id))).status).toBe(200);
    const again = await api().post(`/coupons/${valid.id}/code`).set(bearer(token));
    expect(again.status).toBe(400);
    expect(again.body.error).toBe("Este cupón ya no está disponible.");
  });
});
