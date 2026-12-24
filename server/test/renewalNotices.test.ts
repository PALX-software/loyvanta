import net from "net";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { isMailConfigured } from "../src/lib/mail";
import { prisma } from "../src/lib/prisma";
import { assertProductionEnvironment } from "../src/lib/productionConfig";
import { renewalMail, sendRenewalNotices, upcomingRenewals } from "../src/lib/renewalNotices";
import { signSuperAdminToken } from "../src/middleware/superadmin";
import { api, bearer, createAdmin, createRetailer, createStore, resetDb, TEST_PLAZA_ID } from "./helpers";

// Un buzón SMTP dentro de la prueba: ningún correo sale de esta máquina.
type Received = { to: string[]; data: string };
let inbox: Received[] = [];
let rejecting: RegExp | null = null;
let onMail: (() => Promise<void>) | null = null;
const smtp = net.createServer((socket) => {
  let current: Received = { to: [], data: "" };
  let reading = false;
  let buffer = "";
  socket.write("220 prueba\r\n");
  socket.on("error", () => undefined);
  socket.on("data", async (chunk) => {
    buffer += chunk.toString();
    for (;;) {
      if (reading) {
        const end = buffer.indexOf("\r\n.\r\n");
        if (end < 0) return;
        current.data = buffer.slice(0, end);
        buffer = buffer.slice(end + 5);
        reading = false;
        inbox.push(current);
        current = { to: [], data: "" };
        await onMail?.();
        socket.write("250 ok\r\n");
        continue;
      }
      const eol = buffer.indexOf("\r\n");
      if (eol < 0) return;
      const line = buffer.slice(0, eol);
      buffer = buffer.slice(eol + 2);
      if (/^RCPT/i.test(line)) {
        if (rejecting?.test(line)) { socket.write("550 no\r\n"); continue; }
        current.to.push(/<(.+)>/.exec(line)?.[1] ?? "");
      }
      if (/^DATA/i.test(line)) { reading = true; socket.write("354 sigue\r\n"); continue; }
      if (/^QUIT/i.test(line)) { socket.end("221 adiós\r\n"); return; }
      socket.write("250 ok\r\n");
    }
  });
});

const DAY = 24 * 60 * 60 * 1000;
const SECRET = "s".repeat(32);
const inDays = (days: number) => new Date(Date.now() + days * DAY);
let preapprovals: Record<string, object> = {};
let storeId: string;
let platform: string;

/** Un plan pagado que se renueva en `days` días, igual en Loyvanta y en Mercado Pago. */
async function plan(days: number, data: { storeId?: string | null; period?: string } = {}) {
  const n = Object.keys(preapprovals).length + 1;
  const sub = await prisma.businessSubscription.create({
    data: {
      plazaId: TEST_PLAZA_ID, storeId, plan: data.storeId === null ? "PLAZA" : "PRO", period: "MONTHLY", amountCents: 68440,
      status: "ACTIVE", providerSubscriptionId: `pre${n}`, currentPeriodEnd: inDays(days), ...data,
    },
  });
  preapprovals[`pre${n}`] = {
    id: `pre${n}`, status: "authorized", external_reference: sub.id, next_payment_date: sub.currentPeriodEnd?.toISOString(),
    summarized: { charged_quantity: 1 }, auto_recurring: { frequency: data.period === "ANNUAL" ? 12 : 1, frequency_type: "months", transaction_amount: 684.4, currency_id: "MXN" },
  };
  return sub;
}
const run = (secret = SECRET) => api().post("/jobs/renewal-notices").set({ Authorization: `Bearer ${secret}` });
const list = async () => (await api().get("/superadmin/billing/renewals").set(bearer(platform))).body;

beforeAll(async () => { await new Promise<void>((resolve) => smtp.listen(0, "127.0.0.1", resolve)); });
beforeEach(async () => {
  await resetDb();
  inbox = [];
  rejecting = null;
  onMail = null;
  preapprovals = {};
  for (const [key, value] of Object.entries({
    MERCADOPAGO_ACCESS_TOKEN: "TEST-placeholder-token-not-real", CLIENT_URL: "https://web.test", JOBS_SECRET: SECRET,
    SMTP_URL: `smtp://127.0.0.1:${(smtp.address() as net.AddressInfo).port}`, MAIL_FROM: "avisos@loyvanta.test",
  })) vi.stubEnv(key, value);
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  vi.spyOn(globalThis, "fetch").mockImplementation((async (input: string | URL | Request) => {
    const url = new URL(String(input));
    if (url.origin !== "https://api.mercadopago.com") throw new Error(`Petición inesperada: ${url}`);
    const found = preapprovals[url.pathname.split("/")[2]];
    return new Response(JSON.stringify(found ?? {}), { status: found ? 200 : 404 });
  }) as typeof fetch);
  storeId = (await createStore({ name: "Raíz & Bienestar" })).id;
  await createRetailer(storeId, "local@test.com");
  await createAdmin("plaza@test.com");
  const sa = await prisma.superAdmin.create({ data: { name: "Operador", email: "op@test.com", passwordHash: "x", mustChangePassword: false, totpEnabledAt: new Date(), totpSecret: "x" } });
  platform = signSuperAdminToken(sa.id, sa.passwordChangedAt);
});
afterAll(async () => {
  smtp.close();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  await resetDb();
  await prisma.$disconnect();
});

describe("aviso de renovación", () => {
  it("avisa una sola vez, a quien puede cancelar, y guarda la constancia", async () => {
    const mine = await plan(6);
    const plaza = await plan(5.5, { storeId: null });
    expect((await run()).body).toEqual({ sent: 2, failed: 0, withoutAccount: 0, remaining: 0 });
    expect(inbox.flatMap((m) => m.to).sort()).toEqual(["local@test.com", "plaza@test.com"]);
    expect((await run()).body).toEqual({ sent: 0, failed: 0, withoutAccount: 0, remaining: 0 });
    expect(inbox).toHaveLength(2);
    const notices = await prisma.businessRenewalNotice.findMany();
    expect(notices.map((n) => n.subscriptionId).sort()).toEqual([mine.id, plaza.id].sort());
    expect(notices.every((n) => n.sentAt && n.amountCents === 68440 && n.recipients.length === 1)).toBe(true);
  });

  it("no avisa lo que no se va a cobrar ni antes de tiempo", async () => {
    await plan(9);
    const other = await createStore({ name: "Otro" });
    await plan(6, { storeId: other.id });
    preapprovals.pre2 = { ...preapprovals.pre2, status: "cancelled" };
    expect((await run()).body).toEqual({ sent: 0, failed: 0, withoutAccount: 0, remaining: 0 });
    // Cancelada desde Mercado Pago: también se refleja aquí.
    expect(await prisma.businessSubscription.findFirst({ where: { storeId: other.id } })).toMatchObject({ cancelAtPeriodEnd: true });
    expect(inbox).toHaveLength(0);
  });

  it("si Mercado Pago mueve la fecha unos días no repite; en el siguiente periodo sí", async () => {
    const sub = await plan(5);
    await run();
    const move = async (days: number) => {
      const date = inDays(days);
      preapprovals.pre1 = { ...preapprovals.pre1, next_payment_date: date.toISOString() };
      await prisma.businessSubscription.update({ where: { id: sub.id }, data: { currentPeriodEnd: date, nextChargeAt: date } });
    };
    await move(6.5);
    expect((await run()).body.sent).toBe(0);
    await prisma.businessRenewalNotice.updateMany({ data: { renewsAt: inDays(-24) } });
    expect((await run()).body.sent).toBe(1);
  });

  it("un envío rechazado se reintenta, y no deja correos en los registros", async () => {
    await plan(6);
    rejecting = /./;
    const failed = await run();
    expect([failed.status, failed.body.failed]).toEqual([500, 1]);
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain("local@test.com");
    expect((await list()).renewals).toMatchObject([{ sentAt: null, late: false }]);
    rejecting = null;
    expect((await run()).body).toMatchObject({ sent: 1, failed: 0 });
    expect(await prisma.businessRenewalNotice.count()).toBe(1);
  });

  it("si solo falla una dirección, avisa a las demás y anota a quiénes llegó", async () => {
    await createAdmin("otra@test.com");
    await plan(6, { storeId: null });
    rejecting = /otra@/;
    expect((await run()).body).toMatchObject({ sent: 1, failed: 0 });
    expect(await prisma.businessRenewalNotice.findMany()).toMatchObject([{ recipients: ["plaza@test.com"] }]);
  });

  it("dos ejecuciones a la vez avisan una vez", async () => {
    await plan(6);
    onMail = () => new Promise((resolve) => setTimeout(resolve, 200));
    const results = await Promise.all([sendRenewalNotices(), sendRenewalNotices()]);
    expect(results.map((r) => r.sent).sort()).toEqual([0, 1]);
    expect(inbox).toHaveLength(1);
  });

  it("no da de baja un plan que Mercado Pago no encuentra: queda como fallo", async () => {
    const sub = await plan(6);
    preapprovals = {};
    expect((await run()).status).toBe(500);
    expect(await prisma.businessSubscription.findUnique({ where: { id: sub.id } })).toMatchObject({ status: "ACTIVE", cancelAtPeriodEnd: false });
  });

  it("si se perdió el aviso del último cobro, vuelve a leer la fecha y avisa la siguiente", async () => {
    for (const status of ["ACTIVE", "PAST_DUE"]) {
      const sub = await plan(5, { storeId: status === "ACTIVE" ? storeId : null });
      await prisma.businessSubscription.update({ where: { id: sub.id }, data: { status, currentPeriodEnd: inDays(-26) } });
      // El aviso del periodo anterior no cuenta para este.
      await prisma.businessRenewalNotice.create({
        data: { plazaId: TEST_PLAZA_ID, subscriptionId: sub.id, renewsAt: inDays(-26), amountCents: 68440, recipients: ["x@y.mx"], claimedAt: inDays(-33), sentAt: inDays(-33) },
      });
    }
    expect((await run()).body).toMatchObject({ sent: 2, failed: 0 });
  });

  it("un plan con el último pago rechazado también se avisa antes del siguiente cobro", async () => {
    const sub = await plan(6);
    await prisma.businessSubscription.update({ where: { id: sub.id }, data: { status: "PAST_DUE", currentPeriodEnd: inDays(-25) } });
    // El último cobro aprobado fue hace casi dos meses: sigue atrasado después de leerlo.
    preapprovals.pre1 = { ...preapprovals.pre1, summarized: { charged_quantity: 1, last_charged_date: inDays(-56).toISOString() } };
    expect((await run()).body).toMatchObject({ sent: 1, failed: 0 });
    expect((await prisma.businessSubscription.findUniqueOrThrow({ where: { id: sub.id } })).status).toBe("PAST_DUE");
    expect((await run()).body).toMatchObject({ sent: 0, failed: 0 });
  });

  it("la plataforma no ofrece enviar lo que aún no toca ni enseña cobros lejanos", async () => {
    const sub = await plan(9);
    expect((await list()).renewals).toMatchObject([{ due: false, late: false }]);
    await prisma.businessSubscription.update({ where: { id: sub.id }, data: { status: "PAST_DUE", currentPeriodEnd: inDays(-5), nextChargeAt: inDays(20) } });
    expect((await list()).renewals).toEqual([]);
  });

  it("avisa la fecha del cobro que informa Mercado Pago, aunque no sea el fin del plan", async () => {
    await plan(9);
    const soon = inDays(6);
    preapprovals.pre1 = { ...preapprovals.pre1, next_payment_date: soon.toISOString() };
    await prisma.businessSubscription.updateMany({ data: { nextChargeAt: soon } });
    expect((await run()).body.sent).toBe(1);
    expect(await prisma.businessRenewalNotice.findMany()).toMatchObject([{ renewsAt: soon }]);
    expect((await list()).renewals).toMatchObject([{ renewsAt: soon.toISOString(), late: false }]);
  });

  it("distingue a quien no tiene cuenta, y lo que no dio tiempo queda pendiente", async () => {
    const other = await createStore({ name: "Sin cuenta" });
    await plan(6, { storeId: other.id });
    expect((await run()).body).toEqual({ sent: 0, failed: 1, withoutAccount: 1, remaining: 0 });
    expect(await sendRenewalNotices(new Date(), 0)).toMatchObject({ sent: 0, failed: 0, remaining: 1 });
  });

  it("no usa datos sin confirmar: una referencia ajena es un fallo", async () => {
    await plan(6);
    preapprovals.pre1 = { ...preapprovals.pre1, external_reference: "otra" };
    expect((await run()).body).toMatchObject({ sent: 0, failed: 1 });
    expect(inbox).toHaveLength(0);
  });

  it("marca tarde lo que se avisa con menos de cinco días", async () => {
    await plan(3);
    expect(await upcomingRenewals()).toMatchObject([{ sentAt: null, late: true }]);
    await sendRenewalNotices();
    expect(await upcomingRenewals()).toMatchObject([{ sentAt: expect.any(Date), late: true, store: "Raíz & Bienestar", total: 684.4 }]);
  });
});

describe("el correo", () => {
  it("dice qué, cuánto, cuándo y cómo cancelar, en hora de México y sin HTML del nombre", () => {
    const mail = renewalMail({ plan: "PRO", period: "ANNUAL", amountCents: 654240, renewsAt: new Date("2027-03-25T03:00:00Z"), keptUntil: new Date("2027-03-26T18:00:00Z"), name: "<b>Raíz</b>", isStore: true });
    expect(mail.subject).toBe("Tu Plan Pro de Loyvanta se renueva el 24 de marzo de 2027");
    for (const part of ["$6,542.40 MXN", "24 de marzo de 2027", "un año más", "Conservas el plan hasta el 26 de marzo de 2027", "https://web.test/comercio/dashboard/elite", "sin penalización"]) {
      expect(mail.text).toContain(part);
      expect(mail.html).toContain(part);
    }
    expect(mail.html).not.toContain("<b>Raíz");
  });
});

describe("configuración y acceso", () => {
  it("la tarea exige su secreto y la plataforma su sesión", async () => {
    expect((await run("x".repeat(32))).status).toBe(401);
    expect((await api().post("/jobs/renewal-notices")).status).toBe(401);
    vi.stubEnv("JOBS_SECRET", "corto");
    expect((await run("corto")).status).toBe(404);
    expect((await api().get("/superadmin/billing/renewals")).status).toBe(401);
    expect((await api().post("/superadmin/billing/renewals/notify")).status).toBe(401);
  });

  it("sin correo configurado no envía nada", async () => {
    await plan(6);
    vi.stubEnv("SMTP_URL", "");
    expect((await run()).status).toBe(503);
    expect((await api().post("/superadmin/billing/renewals/notify").set(bearer(platform))).body.code).toBe("MAIL_UNAVAILABLE");
    expect((await list()).mailReady).toBe(false);
    expect(await prisma.businessRenewalNotice.count()).toBe(0);
  });

  it("la plataforma puede enviar los avisos a mano", async () => {
    await plan(6);
    expect((await api().post("/superadmin/billing/renewals/notify").set(bearer(platform))).body).toMatchObject({ sent: 1, failed: 0 });
    expect((await list()).renewals).toMatchObject([{ plaza: "Plaza de pruebas", late: false }]);
  });

  it("valida el servidor y el remitente", () => {
    const ok = { SMTP_URL: "smtps://u:p%40@mail.test:465", MAIL_FROM: "a@b.mx" };
    expect(isMailConfigured(ok)).toBe(true);
    for (const bad of [{ MAIL_FROM: "" }, { MAIL_FROM: "a@b.mx\r\nBcc: x@y.mx" }, { SMTP_URL: "https://mail.test" }, { SMTP_URL: "nada" }, { SMTP_URL: "smtps://u:100%@mail.test" }]) {
      expect(isMailConfigured({ ...ok, ...bad })).toBe(false);
    }
  });

  it("en producción no se puede abrir la contratación sin poder avisar", () => {
    const base = {
      NODE_ENV: "production", JWT_SECRET: "j".repeat(32), TOTP_ENCRYPTION_KEY: "t".repeat(32), CLIENT_URL: "https://web.test",
      DATABASE_URL: "postgresql://loyvanta_api:x@db.test/postgres?schema=loyvanta&sslmode=require", IMAGE_STORAGE: "disabled",
      MERCADOPAGO_ACCESS_TOKEN: "x", MERCADOPAGO_WEBHOOK_SECRET: "y".repeat(16), BUSINESS_BILLING: "on",
      BUSINESS_TERMS_VERSION: "1", BUSINESS_TERMS_URL: "https://web.test/c",
    };
    const mail = { SMTP_URL: "smtps://u:p@mail.test", MAIL_FROM: "a@b.mx" };
    expect(() => assertProductionEnvironment({ ...base, ...mail })).toThrow(/announce renewals/);
    expect(() => assertProductionEnvironment({ ...base, JOBS_SECRET: SECRET })).toThrow(/announce renewals/);
    expect(() => assertProductionEnvironment({ ...base, ...mail, JOBS_SECRET: "corto" })).toThrow(/32/);
    expect(() => assertProductionEnvironment({ ...base, MAIL_FROM: "a@b.mx" })).toThrow(/both SMTP_URL/);
    expect(() => assertProductionEnvironment({ ...base, ...mail, JOBS_SECRET: SECRET })).not.toThrow();
  });
});
