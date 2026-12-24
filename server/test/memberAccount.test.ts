import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { recordRun } from "../src/assistant/runs";
import type { AgentResult } from "../src/assistant/agent";
import { ClosedAccountError } from "../src/lib/memberAccount";
import { awardPoints } from "../src/lib/points";
import { prisma } from "../src/lib/prisma";
import { api, bearer, createAdmin, createPlaza, createRetailer, createStore, registerUser, resetDb, TEST_PLAZA_ID, TEST_PLAZA_SLUG } from "./helpers";

beforeEach(resetDb);
afterAll(() => prisma.$disconnect());

const close = (token: string, password: unknown = "secret123") => api().delete("/member/account").set(bearer(token)).send({ password });
const run = { reply: "Tienes 120 puntos", model: "m", latencyMs: 1, modelLatencyMs: 1, toolLatencyMs: 0, steps: 1, inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0, costUsd: 0.01, toolCalls: [], sources: [], stopReason: "end_turn", error: null } as unknown as AgentResult;

describe("baja de cuenta del socio", () => {
  it("borra los datos personales, cierra las sesiones y conserva las compras de la plaza", async () => {
    const { token, userId } = await registerUser();
    const store = await createStore();
    const retailer = await createRetailer(store.id);
    const admin = await createAdmin();
    const { memberCode } = await prisma.user.findUniqueOrThrow({ where: { id: userId } });
    const buy = () => api().post("/retailer/points/award").set(bearer(retailer)).send({ memberCode, amountSpent: 120, ticketReference: `T-${Math.random()}` });
    expect((await buy()).status).toBeLessThan(300);
    const coupon = await prisma.coupon.create({ data: { plazaId: TEST_PLAZA_ID, title: "Café", description: "d", type: "PERK", value: "1", expiresAt: new Date(Date.now() + 1e8) } });
    await prisma.userCoupon.create({ data: { plazaId: TEST_PLAZA_ID, userId, couponId: coupon.id } });
    await recordRun({ role: "user", actorId: userId, plazaId: TEST_PLAZA_ID }, "¿Cuántos puntos tengo?", run);

    await close(token).expect(200, { ok: true });

    const row = await prisma.user.findUniqueOrThrow({ where: { id: userId } });
    expect(row).toMatchObject({ name: "Cuenta eliminada", points: 0, passwordHash: "!" });
    expect(JSON.stringify(row)).not.toMatch(/ana@test\.com|"Ana"/);
    expect(row.memberCode).not.toBe(memberCode);
    expect(await prisma.assistantRun.count()).toBe(0);
    expect(await prisma.userCoupon.findFirstOrThrow()).toMatchObject({ status: "CANCELED" });
    expect(await prisma.pointsTransaction.count({ where: { userId } })).toBe(1);

    await api().get("/wallet").set(bearer(token)).expect(401);
    await close(token).expect(401);
    await api().post("/auth/login").send({ plazaSlug: TEST_PLAZA_SLUG, email: "ana@test.com", password: "secret123" }).expect(401);
    expect((await buy()).status).toBe(404);
    const byNewCode = await api().post("/retailer/points/award").set(bearer(retailer)).send({ memberCode: row.memberCode, amountSpent: 50 });
    expect(byNewCode.status).toBe(404);
    const metrics = (await api().get("/admin/metrics").set(bearer(admin)).expect(200)).body;
    expect(metrics).toMatchObject({ totalMembers: 0, totalVisits: 1 });
  });

  it("el mismo correo puede registrarse otra vez y empieza de cero", async () => {
    const first = await registerUser();
    await prisma.user.update({ where: { id: first.userId }, data: { points: 900 } });
    await close(first.token).expect(200);
    const second = await registerUser();
    expect(second.userId).not.toBe(first.userId);
    expect((await api().get("/wallet").set(bearer(second.token)).expect(200)).body.points).toBe(0);
  });

  it("solo elimina la cuenta de esa plaza", async () => {
    await createPlaza("otra-plaza");
    const here = await registerUser();
    const there = await registerUser("ana@test.com", "otra-plaza");
    await close(here.token).expect(200);
    await api().get("/wallet").set(bearer(there.token)).expect(200);
  });

  it("pide la contraseña correcta, sin cerrar la sesión, y limita los intentos", async () => {
    const { userId } = await registerUser();
    const other = await registerUser("beto@test.com");
    expect((await close(other.token, "incorrecta").expect(400)).body.code).toBe("WRONG_PASSWORD");
    await close(other.token, "").expect(400);
    await api().delete("/member/account").set(bearer(other.token)).send({ password: "secret123", userId }).expect(400);
    await api().get("/wallet").set(bearer(other.token)).expect(200);
    await close(other.token, "incorrecta").expect(400);
    await close(other.token, "incorrecta").expect(400);
    await close(other.token).expect(429);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: other.userId } })).email).toBe("beto@test.com");
  });

  it("no la elimina con una suscripción anterior que todavía puede cobrarse", async () => {
    const { token, userId } = await registerUser();
    await prisma.subscription.create({ data: { userId, provider: "MERCADOPAGO", status: "ACTIVE" } });
    expect((await close(token).expect(409)).body.code).toBe("OPEN_SUBSCRIPTION");
    await prisma.subscription.updateMany({ data: { status: "CANCELED" } });
    // El proveedor conserva el nombre y el correo de su cliente: lo cierra soporte.
    await prisma.user.update({ where: { id: userId }, data: { stripeCustomerId: "cus_1" } });
    expect((await close(token).expect(409)).body.code).toBe("OPEN_SUBSCRIPTION");
    await prisma.user.update({ where: { id: userId }, data: { stripeCustomerId: null } });
    await close(token).expect(200);
  });

  it("dos bajas a la vez no fallan y una respuesta tardía del Asistente no se guarda", async () => {
    const { token, userId } = await registerUser();
    const statuses = (await Promise.all([close(token), close(token)])).map((r) => r.status);
    expect(statuses).toContain(200);
    expect(statuses.every((s) => s === 200 || s === 401 || s === 400)).toBe(true);
    await recordRun({ role: "user", actorId: userId, plazaId: TEST_PLAZA_ID }, "Soy Ana", run);
    expect(await prisma.assistantRun.findFirstOrThrow()).toMatchObject({ question: "", reply: "", costUsd: 0.01 });
  });

  it("una compra o visita que iba en camino no acredita puntos a una cuenta eliminada", async () => {
    const { token, userId } = await registerUser();
    const store = await createStore();
    await close(token).expect(200);
    const purchase = { storeId: store.id, amountSpent: 100, purchase: true };
    await expect(awardPoints(TEST_PLAZA_ID, userId, 100, "Compra en tienda", purchase)).rejects.toBeInstanceOf(ClosedAccountError);
    await expect(awardPoints(TEST_PLAZA_ID, userId, 10, "Visita", { storeId: store.id })).rejects.toBeInstanceOf(ClosedAccountError);
    expect(await prisma.pointsTransaction.count()).toBe(0);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: userId } })).points).toBe(0);
  });

  it("nadie se registra con el dominio reservado de las cuentas eliminadas", async () => {
    const data = { plazaSlug: TEST_PLAZA_SLUG, name: "Ana", password: "secret123" };
    for (const email of ["x@cuenta-eliminada.invalid", "x@Cuenta-Eliminada.INVALID"]) {
      await api().post("/auth/register").send({ ...data, email }).expect(400);
    }
    expect(await prisma.user.count()).toBe(0);
  });
});
