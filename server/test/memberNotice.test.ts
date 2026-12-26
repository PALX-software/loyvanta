import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Mail } from "../src/lib/mail";
import { prisma } from "../src/lib/prisma";
import { assertProductionEnvironment } from "../src/lib/productionConfig";
import { applyMemberRetention } from "../src/lib/memberRetention";
import { api, bearer, createPlaza, createRetailer, createStore, registerUser, resetDb, TEST_PLAZA_ID, TEST_PLAZA_SLUG } from "./helpers";

const outbox: Mail[] = [];
let failing = false;
let rejected: string[] = [];
let command = "RCPT TO";
vi.mock("../src/lib/mail", async (original) => ({
  ...(await original<typeof import("../src/lib/mail")>()),
  isMailConfigured: () => true,
  sendMail: async (mail: Mail) => {
    if (failing) throw new Error("sin servidor");
    if (rejected.includes(mail.to[0])) throw Object.assign(new Error("no existe"), { code: "EENVELOPE", command, responseCode: 550 });
    outbox.push(mail);
    return mail.to;
  },
}));

const DAY = 24 * 60 * 60 * 1000;
const SECRET = "s".repeat(32);
const ago = (days: number) => new Date(Date.now() - days * DAY);
const find = (id: string) => prisma.user.findUniqueOrThrow({ where: { id } });

beforeEach(async () => {
  await resetDb();
  outbox.length = 0;
  failing = false;
  rejected = [];
  command = "RCPT TO";
});
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });
afterAll(() => prisma.$disconnect());

describe("aviso de privacidad para socios", () => {
  const data = { plazaSlug: TEST_PLAZA_SLUG, name: "Ana", email: "ana@test.com", password: "secret123" };
  const register = (extra: object = {}) => api().post("/auth/register").send({ ...data, ...extra });

  it("sin aviso publicado, el registro sigue igual y no deja una constancia ficticia", async () => {
    expect((await api().get("/public/member-notice").expect(200)).body).toEqual({ version: null, url: null });
    const { body } = await register({ noticeVersion: "2026-12-24", adult: true }).expect(201);
    expect(await find(body.user.id)).toMatchObject({ privacyNoticeVersion: null, privacyNoticeAt: null });
  });

  it("publicado, exige haber visto esa versión y ser mayor de edad, y guarda cuál y cuándo", async () => {
    vi.stubEnv("MEMBER_NOTICE_VERSION", "2026-12-24");
    vi.stubEnv("CLIENT_URL", "https://loyvanta.test");
    expect((await api().get("/public/member-notice")).body).toEqual({ version: "2026-12-24", url: "https://loyvanta.test/aviso-de-privacidad/socios/" });
    expect((await register().expect(400)).body.code).toBe("NOTICE_REQUIRED");
    expect((await register({ noticeVersion: "2026-01-01", adult: true }).expect(400)).body.code).toBe("NOTICE_REQUIRED");
    expect((await register({ noticeVersion: "2026-12-24" }).expect(400)).body.code).toBe("ADULT_REQUIRED");
    expect((await register({ noticeVersion: "2026-12-24", adult: false }).expect(400)).body.code).toBe("ADULT_REQUIRED");
    expect(await prisma.user.count()).toBe(0);
    const { body } = await register({ noticeVersion: "2026-12-24", adult: true }).expect(201);
    const user = await find(body.user.id);
    expect(user.privacyNoticeVersion).toBe("2026-12-24");
    expect(Date.now() - user.privacyNoticeAt!.getTime()).toBeLessThan(60_000);
  });
});

describe("conservación de datos de socios", () => {
  const member = async (email: string, days: number, noticeDays?: number) => {
    const user = await registerUser(email);
    await prisma.user.update({ where: { id: user.userId }, data: { lastActiveAt: ago(days), inactivityNoticeAt: noticeDays === undefined ? null : ago(noticeDays) } });
    return user;
  };

  it("avisa a los 24 meses y elimina 30 días después; lo demás no se toca", async () => {
    const recent = await member("reciente@test.com", 700);
    const unused = await member("sinuso@test.com", 740);
    const waiting = await member("espera@test.com", 760, 29);
    const due = await member("vence@test.com", 770, 31);
    expect(await applyMemberRetention()).toMatchObject({ closed: 1, noticed: 1, failed: 0, remaining: false });
    expect(outbox.map((m) => m.to)).toEqual([["sinuso@test.com"]]);
    expect(outbox[0].text).toContain(`/miembro?plaza=${TEST_PLAZA_SLUG}`);
    expect((await find(due.userId)).name).toBe("Cuenta eliminada");
    expect((await find(waiting.userId)).email).toBe("espera@test.com");
    expect((await find(recent.userId)).inactivityNoticeAt).toBeNull();
    expect((await find(unused.userId)).inactivityNoticeAt).not.toBeNull();
    // Repetirla no avisa otra vez.
    expect(await applyMemberRetention()).toMatchObject({ closed: 0, noticed: 0 });
  });

  it("entrar o comprar conserva la cuenta", async () => {
    const visitor = await member("entra@test.com", 770, 31);
    const buyer = await member("compra@test.com", 770, 31);
    await api().get("/wallet").set(bearer(visitor.token)).expect(200);
    const store = await createStore();
    const retailer = await createRetailer(store.id);
    const { memberCode } = await find(buyer.userId);
    await api().post("/retailer/points/award").set(bearer(retailer)).send({ memberCode, amountSpent: 100 });
    expect(await applyMemberRetention()).toMatchObject({ closed: 0, noticed: 0 });
    for (const { userId } of [visitor, buyer]) {
      const user = await find(userId);
      expect(user.inactivityNoticeAt).toBeNull();
      expect(Date.now() - user.lastActiveAt.getTime()).toBeLessThan(60_000);
    }
  });

  it("sin poder avisar no se elimina, y una plaza suspendida se salta", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const user = await member("sinuso@test.com", 900);
    failing = true;
    expect(await applyMemberRetention()).toMatchObject({ noticed: 0, failed: 1 });
    expect((await find(user.userId)).inactivityNoticeAt).toBeNull();
    failing = false;
    await prisma.user.update({ where: { id: user.userId }, data: { inactivityTriedAt: null } });
    const other = await createPlaza("otra-plaza");
    const { userId } = await registerUser("otra@test.com", "otra-plaza");
    await prisma.user.update({ where: { id: userId }, data: { lastActiveAt: ago(900), inactivityNoticeAt: ago(60) } });
    await prisma.plaza.update({ where: { id: other.id }, data: { status: "SUSPENDED" } });
    await applyMemberRetention();
    expect((await find(userId)).email).toBe("otra@test.com");
    // Al reactivarla no se elimina con el aviso viejo: se avisa otra vez.
    await prisma.plaza.update({ where: { id: other.id }, data: { status: "ACTIVE" } });
    expect(await applyMemberRetention()).toMatchObject({ closed: 0, noticed: 1 });
    expect((await find(userId)).email).toBe("otra@test.com");
  });

  it("una dirección que rechaza el correo no detiene al resto ni elimina la cuenta", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const bad = await member("muerta@test.com", 900);
    await member("viva@test.com", 800);
    rejected = ["muerta@test.com"];
    expect(await applyMemberRetention()).toMatchObject({ noticed: 1, undeliverable: 1, failed: 0 });
    const { inactivityNoticeAt, inactivityTriedAt } = await find(bad.userId);
    expect(inactivityNoticeAt).toBeNull();
    expect(inactivityTriedAt).not.toBeNull();
  });

  it("si el correo rechaza a nuestro remitente, la tarea falla para que se revise", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    await member("viva@test.com", 800);
    rejected = ["viva@test.com"];
    command = "MAIL FROM";
    expect(await applyMemberRetention()).toMatchObject({ noticed: 0, undeliverable: 0, failed: 1 });
  });

  it("dos ejecuciones a la vez avisan una sola vez", async () => {
    await member("sinuso@test.com", 900);
    await Promise.all([applyMemberRetention(), applyMemberRetention()]);
    expect(outbox).toHaveLength(1);
  });

  it("iniciar sesión basta para conservar la cuenta", async () => {
    const user = await member("vence@test.com", 770, 31);
    await api().post("/auth/login").send({ plazaSlug: TEST_PLAZA_SLUG, email: "vence@test.com", password: "secret123" }).expect(200);
    expect((await find(user.userId)).inactivityNoticeAt).toBeNull();
    expect(await applyMemberRetention()).toMatchObject({ closed: 0 });
  });

  it("borra las preguntas de socios con más de 12 meses", async () => {
    const run = { plazaId: TEST_PLAZA_ID, actorId: "x", question: "?", model: "m", latencyMs: 1, modelLatencyMs: 1, toolLatencyMs: 0, steps: 1, toolCalls: [], sources: [] };
    await prisma.assistantRun.createMany({ data: [
      { ...run, role: "user", createdAt: ago(370) }, { ...run, role: "user", createdAt: ago(360) }, { ...run, role: "admin", createdAt: ago(370) },
    ] });
    expect((await applyMemberRetention()).questions).toBe(1);
    expect(await prisma.assistantRun.count()).toBe(2);
  });

  it("la tarea está apagada mientras no se encienda", async () => {
    vi.stubEnv("JOBS_SECRET", SECRET);
    const run = () => api().post("/jobs/member-retention").set({ Authorization: `Bearer ${SECRET}` });
    await member("vence@test.com", 770, 31);
    await run().expect(503);
    expect(await prisma.user.count({ where: { email: "vence@test.com" } })).toBe(1);
    vi.stubEnv("MEMBER_RETENTION", "on");
    expect((await run().expect(200)).body.closed).toBe(1);
  });
});

it("producción rechaza una versión del aviso o un interruptor mal escritos", () => {
  const env = {
    NODE_ENV: "production", JWT_SECRET: "j".repeat(40), TOTP_ENCRYPTION_KEY: "t".repeat(40), CLIENT_URL: "https://loyvanta.test", IMAGE_STORAGE: "disabled",
    DATABASE_URL: "postgresql://loyvanta_api.ref:x@h.example.com:5432/postgres?schema=loyvanta&sslmode=require",
  };
  expect(() => assertProductionEnvironment({ ...env, MEMBER_NOTICE_VERSION: "2026-12-24" })).not.toThrow();
  expect(() => assertProductionEnvironment({ ...env, MEMBER_NOTICE_VERSION: "uno" })).toThrow(/MEMBER_NOTICE_VERSION/);
  expect(() => assertProductionEnvironment({ ...env, MEMBER_RETENTION: "si" })).toThrow(/MEMBER_RETENTION/);
  expect(() => assertProductionEnvironment({ ...env, MEMBER_RETENTION: "on" })).toThrow(/JOBS_SECRET/);
});
