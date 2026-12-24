import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { reserveAssistantCost, resetAssistantBudgetForTests } from "../src/assistant/budget";
import { setAssistantClientForTests } from "../src/assistant/client";
import { prisma } from "../src/lib/prisma";
import { api, bearer, createRetailer, createStore, registerUser, resetDb, TEST_PLAZA_ID, TEST_PLAZA_SLUG } from "./helpers";

beforeEach(async () => { await resetDb(); });
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });
afterAll(async () => { await resetDb(); await prisma.$disconnect(); });

describe("contraseña del socio", () => {
  const change = (token: string, body: object) => api().post("/auth/password").set(bearer(token)).send(body);
  const good = { currentPassword: "secret123", newPassword: "otra-clave-9" };

  it("la cambia, cierra las demás sesiones y deja abierta esta", async () => {
    const { token } = await registerUser();
    const res = await change(token, good);
    expect(res.status).toBe(200);
    expect((await api().get("/wallet").set(bearer(token))).status).toBe(401);
    expect((await api().get("/wallet").set(bearer(res.body.token))).status).toBe(200);
    const login = (password: string) => api().post("/auth/login").send({ plazaSlug: TEST_PLAZA_SLUG, email: "ana@test.com", password });
    expect((await login("secret123")).status).toBe(401);
    expect((await login("otra-clave-9")).status).toBe(200);
  });

  it("exige la actual, una nueva distinta y de 8 caracteres, y la sesión de un socio", async () => {
    const { token } = await registerUser();
    expect((await change(token, { ...good, currentPassword: "mala" })).body.code).toBe("WRONG_PASSWORD");
    expect((await change(token, { ...good, newPassword: "secret123" })).body.code).toBe("PASSWORD_UNCHANGED");
    expect((await change(token, { ...good, newPassword: "corta" })).status).toBe(400);
    const retailer = await createRetailer((await createStore()).id);
    expect((await change(retailer, good)).status).toBe(403);
    for (let i = 0; i < 7; i++) await change(token, { ...good, currentPassword: "mala" });
    expect((await change(token, good)).status).toBe(429);
  });

  it("una cuenta dada de baja no la puede cambiar ni recuperar el acceso", async () => {
    const { token, userId } = await registerUser();
    expect((await api().delete("/member/account").set(bearer(token)).send({ password: "secret123" })).status).toBeLessThan(300);
    expect((await change(token, good)).status).toBe(401);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: userId } })).passwordHash).toBe("!");
  });
});

describe("alertas por totales del día", () => {
  it("avisa una vez del total de un socio y del total del local, aunque cada compra sea normal", async () => {
    vi.stubEnv("FRAUD_ALERT_MEMBER_DAILY_MXN", "25000");
    vi.stubEnv("FRAUD_ALERT_STORE_DAILY_MXN", "50000");
    const store = await createStore();
    const retailer = await createRetailer(store.id);
    const buy = async (userId: string) => {
      const { memberCode } = await prisma.user.findUniqueOrThrow({ where: { id: userId } });
      expect((await api().post("/retailer/points/award").set(bearer(retailer)).send({ memberCode, amountSpent: 15000 })).status).toBe(200);
    };
    const kinds = async () => (await prisma.fraudAlert.findMany({ orderBy: { createdAt: "asc" } })).map((a) => `${a.kind}:${(a.detail as { spentTodayMxn: number }).spentTodayMxn}`);
    const ana = await registerUser();
    const beto = await registerUser("beto@test.com");
    await buy(ana.userId);
    expect(await kinds()).toEqual([]);
    await buy(ana.userId);
    await buy(ana.userId);
    expect(await kinds()).toEqual(["MEMBER_DAILY_TOTAL:30000"]);
    await buy(beto.userId);
    await buy(beto.userId);
    expect(await kinds()).toEqual(["MEMBER_DAILY_TOTAL:30000", "STORE_DAILY_TOTAL:60000", "MEMBER_DAILY_TOTAL:30000"]);
  });
});

describe("tope diario de check-in", () => {
  it("suma todos los locales, también con peticiones a la vez", async () => {
    vi.stubEnv("CHECKIN_DAILY_LIMIT", "2");
    for (let i = 0; i < 4; i++) await createStore({ name: `Local ${i}`, latitude: 19 + i, longitude: -99 });
    const { token, userId } = await registerUser();
    const results = await Promise.all([0, 1, 2, 3].map((i) => api().post("/points/checkin").set(bearer(token)).send({ latitude: 19 + i, longitude: -99 })));
    expect(results.filter((r) => r.body.checkedIn)).toHaveLength(2);
    expect(results.filter((r) => r.body.reason === "DAILY_LIMIT")).toHaveLength(2);
    expect(await prisma.pointsTransaction.count({ where: { userId } })).toBe(2);
  });
});

describe("gasto diario del Asistente", () => {
  it("deja de responder al llegar al tope de la plaza o al general, y cuenta lo gastado antes de reiniciar", async () => {
    const create = vi.fn();
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    setAssistantClientForTests({ beta: { messages: { create } } } as never);
    const { token, userId } = await registerUser();
    const ask = () => api().post("/assistant/chat").set(bearer(token)).send({ messages: [{ role: "user", content: "hola" }] });
    await prisma.assistantRun.create({
      data: { plazaId: TEST_PLAZA_ID, role: "user", actorId: userId, question: "x", model: "m", latencyMs: 1, modelLatencyMs: 1, toolLatencyMs: 0, steps: 1, costUsd: 5, toolCalls: [], sources: [] },
    });
    resetAssistantBudgetForTests();
    expect((await ask()).body.error).toMatch(/límite de preguntas/);
    expect(create).not.toHaveBeenCalled();

    vi.stubEnv("ASSISTANT_DAILY_BUDGET_USD_PER_PLAZA", "100");
    create.mockRejectedValue(new Error("sin red"));
    expect((await ask()).status).toBe(502);
    // Una pregunta en curso ocupa su parte, y se ajusta al costo real al terminar.
    vi.stubEnv("ASSISTANT_DAILY_BUDGET_USD", "5.1");
    const settle = await reserveAssistantCost("otra-plaza");
    expect((await ask()).status).toBe(503);
    settle!(0);
    expect((await ask()).status).toBe(502);
    settle!(5);
    expect((await ask()).status).toBe(503);
    setAssistantClientForTests(null);
    resetAssistantBudgetForTests();
  });
});
