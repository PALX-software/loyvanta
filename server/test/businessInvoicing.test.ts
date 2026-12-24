import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { recordBusinessPayments, splitIva } from "../src/lib/businessInvoicing";
import { prisma } from "../src/lib/prisma";
import { signSuperAdminToken } from "../src/middleware/superadmin";
import { api, bearer, createAdmin, createRetailer, createStore, resetDb, TEST_PLAZA_ID } from "./helpers";

// Ninguna petición sale del proceso: Mercado Pago es esta lista de cobros.
type Charge = { payment: { id: string; status: string } | null; transaction_amount?: number; debit_date?: string };
let charges: Charge[] = [];
let down = false;
let missing = false;
let preapproval: object = {};
const UUID = "6F9619FF-8B86-D011-B42D-00CF4FC964FF";
const RFC = "ABC010203AB1";
const PUBLIC = "XAXX010101000";
const OTHER_UUID = "7F9619FF-8B86-D011-B42D-00CF4FC964FF";

let storeId: string;
let retailer: string;
let admin: string;
let platform: string;
const profile = { taxId: "abc010203ab1", legalName: "RAIZ BIENESTAR", taxRegime: "601", postalCode: "72023", cfdiUse: "G03", email: "facturas@test.com" };
const put = (body: object, token = retailer, base = "/retailer/elite") => api().put(`${base}/billing/profile`).set(bearer(token)).send(body);
const billing = async (token = retailer, base = "/retailer/elite") => (await api().get(`${base}/billing`).set(bearer(token))).body;
const list = async (filter = "pending", page = 1) => (await api().get(`/superadmin/billing/payments?filter=${filter}&page=${page}`).set(bearer(platform))).body;
const invoice = (id: string, body: object) =>
  api().post(`/superadmin/billing/payments/${id}/invoice`).set(bearer(platform)).send({ taxId: RFC, otherTaxId: false, previousUuid: null, refunded: false, ...body });
const check = async () => (await api().post("/superadmin/billing/check").set(bearer(platform))).body;
const approved = (n: number, amount = 684.4): Charge => ({ payment: { id: `pay${n}`, status: "approved" }, transaction_amount: amount, debit_date: new Date(Date.UTC(2027, 0, n)).toISOString() });

function subscription(data: object = {}) {
  return prisma.businessSubscription.create({
    data: { plazaId: TEST_PLAZA_ID, storeId, plan: "PRO", period: "MONTHLY", amountCents: 68440, status: "ACTIVE", providerSubscriptionId: "pre1", ...data },
  });
}

beforeEach(async () => {
  await resetDb();
  charges = [];
  down = false;
  missing = false;
  for (const [key, value] of Object.entries({
    MERCADOPAGO_ACCESS_TOKEN: "TEST-placeholder-token-not-real", MERCADOPAGO_WEBHOOK_SECRET: "mp_webhook_secret_test_only_0001",
    BUSINESS_BILLING: "on", BUSINESS_TERMS_VERSION: "1", BUSINESS_TERMS_URL: "https://loyvanta.test/x",
  })) vi.stubEnv(key, value);
  vi.spyOn(globalThis, "fetch").mockImplementation((async (input: string | URL | Request) => {
    const url = new URL(String(input));
    if (missing) return new Response("{}", { status: 404 });
    if (url.pathname === "/preapproval/pre1" && !down) return new Response(JSON.stringify(preapproval), { status: 200 });
    if (url.origin !== "https://api.mercadopago.com" || url.pathname !== "/authorized_payments/search") throw new Error(`Petición inesperada: ${url}`);
    if (down) return new Response("{}", { status: 500 });
    const [offset, limit] = ["offset", "limit"].map((k) => Number(url.searchParams.get(k)));
    const results = charges.slice(offset, offset + limit).map((c) => ({ preapproval_id: url.searchParams.get("preapproval_id"), ...c }));
    return new Response(JSON.stringify({ results, paging: { total: charges.length } }), { status: 200 });
  }) as typeof fetch);
  storeId = (await createStore()).id;
  retailer = await createRetailer(storeId, "local@test.com");
  admin = await createAdmin("plaza@test.com");
  const sa = await prisma.superAdmin.create({ data: { name: "Operador", email: "op@test.com", passwordHash: "x", mustChangePassword: false, totpEnabledAt: new Date(), totpSecret: "x" } });
  platform = signSuperAdminToken(sa.id, sa.passwordChangedAt);
});
afterAll(async () => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  await resetDb();
  await prisma.$disconnect();
});

describe("datos fiscales", () => {
  it("guarda los del local y los de la plaza por separado, y se pueden corregir", async () => {
    const saved = await put(profile);
    expect(saved.status).toBe(200);
    expect(saved.body.profile).toEqual({ ...profile, taxId: "ABC010203AB1" });
    expect((await billing(admin, "/admin/elite")).profile).toBeNull();
    await put({ ...profile, taxId: "GODE561231GR8", taxRegime: "612" }, admin, "/admin/elite");
    await put({ ...profile, postalCode: "72000" });
    expect((await billing()).profile).toMatchObject({ taxId: "ABC010203AB1", postalCode: "72000" });
    expect((await billing(admin, "/admin/elite")).profile.taxId).toBe("GODE561231GR8");
    expect(await prisma.businessTaxProfile.count()).toBe(2);
  });

  it("dos guardados a la vez dejan una sola fila", async () => {
    const results = await Promise.all([put(profile), put({ ...profile, postalCode: "72000" })]);
    expect(results.map((r) => r.status)).toEqual([200, 200]);
    expect(await prisma.businessTaxProfile.count()).toBe(1);
  });

  it("rechaza datos que el SAT no aceptaría", async () => {
    for (const bad of [
      { taxId: "XAXX010101000", taxRegime: "616", cfdiUse: "S01" },
      { taxId: "ABC011303AB1" },
      { taxRegime: "612" }, // persona física con RFC de persona moral
      { taxId: "GODE561231GR8", taxRegime: "601" },
      { taxId: "GODE561231GR8", taxRegime: "605" }, // sueldos no admite G03
      { taxRegime: "999" },
      { postalCode: "7202" },
      { cfdiUse: "D01" },
      { storeId: "otro" },
    ]) expect((await put({ ...profile, ...bad })).status, JSON.stringify(bad)).toBe(400);
    expect((await put({ ...profile, taxId: "GODE561231GR8", taxRegime: "605", cfdiUse: "S01" })).status).toBe(200);
  });

  it("no los pide mientras los cobros estén apagados, salvo a quien ya contrató", async () => {
    vi.stubEnv("BUSINESS_BILLING", "off");
    expect((await put(profile)).status).toBe(503);
    await subscription();
    expect((await put(profile)).status).toBe(200);
  });
});

describe("registro de cobros", () => {
  it("guarda todos los cobros, de varias páginas, una sola vez y sigue sus cambios", async () => {
    const sub = await subscription();
    charges = [...Array.from({ length: 17 }, (_, i) => approved(i + 1)), { payment: { id: "rech", status: "rejected" } }, { payment: null }];
    await recordBusinessPayments(sub);
    charges[16].payment!.status = "refunded";
    await recordBusinessPayments(sub, { paymentId: "pay1", status: "approved" });
    const rows = await prisma.businessPayment.findMany({ orderBy: { paidAt: "asc" } });
    expect(rows).toHaveLength(17);
    expect(rows[0]).toMatchObject({ amountCents: 68440, status: "APPROVED", plazaId: TEST_PLAZA_ID, paidAt: new Date("2027-01-01T00:00:00Z") });
    expect(rows[16].status).toBe("REFUNDED");
  });

  it("registra el cobro del aviso aunque la búsqueda todavía no lo incluya", async () => {
    await recordBusinessPayments(await subscription(), { paymentId: "nuevo", status: "approved" });
    expect(await prisma.businessPayment.findMany()).toMatchObject([{ providerPaymentId: "nuevo", amountCents: 68440 }]);
  });

  it("separa el IVA sin perder centavos", () => {
    expect(splitIva(33640)).toEqual({ base: 290, iva: 46.4, total: 336.4 });
    expect(splitIva(2213280)).toEqual({ base: 19080, iva: 3052.8, total: 22132.8 });
  });

  it("cada quien ve solo sus cobros, sin identificadores de Mercado Pago", async () => {
    charges = [approved(1)];
    await recordBusinessPayments(await subscription());
    const other = await createRetailer((await createStore({ name: "Otro" })).id, "otro@test.com");
    const mine = await billing();
    expect(mine.payments).toMatchObject([{ planName: "Plan Pro", base: 590, total: 684.4, status: "APPROVED", invoiceUuid: null }]);
    expect(JSON.stringify(mine)).not.toContain("pay1");
    expect((await billing(other)).payments).toEqual([]);
    expect((await billing(admin, "/admin/elite")).payments).toEqual([]);
  });
});

describe("facturas registradas por la plataforma", () => {
  let id: string;
  beforeEach(async () => {
    charges = [approved(1), approved(2)];
    await recordBusinessPayments(await subscription());
    id = (await prisma.businessPayment.findFirstOrThrow({ where: { providerPaymentId: "pay1" } })).id;
  });

  it("lista lo pendiente con los datos fiscales y guarda el folio con su bitácora", async () => {
    expect((await list()).payments[0]).toMatchObject({ id, store: "Tienda Test", taxProfile: null });
    expect((await invoice(id, { uuid: UUID })).body.code).toBe("TAX_PROFILE_CHANGED");
    await put(profile);
    expect((await list()).payments[0].taxProfile).toMatchObject({ taxId: "ABC010203AB1", taxRegime: "601 General de Ley Personas Morales", cfdiUse: "G03 Gastos en general" });
    expect((await invoice(id, { uuid: UUID.toLowerCase() })).status).toBe(200);
    expect((await list()).total).toBe(1);
    expect((await list("invoiced")).payments).toMatchObject([{ id, invoiceUuid: UUID, invoiceTaxId: "ABC010203AB1" }]);
    expect((await billing()).payments.find((p: { id: string }) => p.id === id).invoiceUuid).toBe(UUID);
    expect(await prisma.superAdminAuditLog.findMany()).toMatchObject([{ action: "INVOICE_RECORD", targetId: id, plazaId: TEST_PLAZA_ID }]);
  });

  it("un folio no se repite, salvo en una factura global", async () => {
    const other = (await prisma.businessPayment.findFirstOrThrow({ where: { providerPaymentId: "pay2" } })).id;
    for (const target of [id, other]) expect((await invoice(target, { uuid: UUID, taxId: PUBLIC })).status).toBe(200);
    await put(profile);
    expect((await invoice(other, { uuid: UUID, previousUuid: UUID })).body.code).toBe("INVOICE_USED");
    expect((await invoice(other, { uuid: OTHER_UUID, previousUuid: UUID })).status).toBe(200);
    expect((await invoice(id, { uuid: OTHER_UUID, taxId: PUBLIC, previousUuid: UUID })).body.code).toBe("INVOICE_USED");
    expect((await invoice(id, { uuid: "123" })).status).toBe(400);
    expect((await invoice("nadie", { uuid: UUID })).status).toBe(404);
  });

  it("no factura un cobro devuelto desde Mercado Pago ni sin poder comprobarlo", async () => {
    await put(profile);
    down = true;
    expect((await invoice(id, { uuid: UUID })).status).toBe(503);
    down = false;
    charges[0].payment!.status = "refunded";
    expect((await invoice(id, { uuid: UUID })).body.code).toBe("PAYMENT_REFUNDED");
    expect((await list("refunded")).payments).toMatchObject([{ id, invoiceUuid: null }]);
    // La factura ya se había emitido: su folio se guarda para poder corregirla.
    expect((await invoice(id, { uuid: UUID, refunded: true })).status).toBe(200);
    expect((await list("refunded")).payments).toMatchObject([{ id, invoiceUuid: UUID }]);
  });

  it("solo factura lo que Mercado Pago confirma como aprobado", async () => {
    await put(profile);
    charges[0].payment!.status = "in_mediation";
    expect((await invoice(id, { uuid: UUID })).body.code).toBe("PAYMENT_REFUNDED");
    expect((await list("refunded")).payments).toMatchObject([{ id, status: "CHARGED_BACK" }]);
    // La disputa se ganó.
    charges[0].payment!.status = "approved";
    expect((await invoice(id, { uuid: UUID })).status).toBe(200);
    charges = [];
    expect((await invoice(id, { uuid: OTHER_UUID, previousUuid: UUID })).body.code).toBe("PAYMENT_UNCONFIRMED");
  });

  it("si el cliente cambió su RFC después de emitirse la factura, hay que confirmarlo", async () => {
    await put({ ...profile, taxId: "XYZ010203AB1" });
    expect((await invoice(id, { uuid: UUID })).body.code).toBe("TAX_PROFILE_CHANGED");
    expect((await invoice(id, { uuid: UUID, taxId: "ABC", otherTaxId: true })).status).toBe(400);
    expect((await invoice(id, { uuid: UUID, otherTaxId: true })).status).toBe(200);
    expect((await list("invoiced")).payments).toMatchObject([{ invoiceTaxId: RFC }]);
  });

  it("comprobar no da de baja un plan que Mercado Pago no encuentra", async () => {
    missing = true;
    expect(await check()).toMatchObject({ checked: 0, failed: 1 });
    expect(await prisma.businessSubscription.findFirstOrThrow()).toMatchObject({ status: "ACTIVE", cancelAtPeriodEnd: false, paymentsCheckedAt: null });
  });

  it("no pisa el folio que registró otra persona y conserva el que se corrige", async () => {
    await put(profile);
    const results = await Promise.all([invoice(id, { uuid: UUID }), invoice(id, { uuid: OTHER_UUID })]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(results.find((r) => r.status === 409)?.body.code).toBe("INVOICE_CHANGED");
    const [current] = (await list("invoiced")).payments;
    // Aunque el cliente cambie su RFC, la factura emitida conserva el suyo.
    await put({ ...profile, taxId: "XYZ010203AB1" });
    const fixed = "8F9619FF-8B86-D011-B42D-00CF4FC964FF";
    expect((await invoice(id, { uuid: fixed, previousUuid: current.invoiceUuid })).status).toBe(200);
    expect((await list("invoiced")).payments).toMatchObject([{ invoiceUuid: fixed, invoiceTaxId: RFC, replacedInvoiceUuids: [current.invoiceUuid] }]);
  });

  it("comprobar encuentra devoluciones y cobros que no se avisaron, también tras cancelar", async () => {
    const sub = await prisma.businessSubscription.update({
      where: { providerSubscriptionId: "pre1" },
      data: { status: "CANCELED", currentPeriodEnd: new Date() },
    });
    preapproval = { id: "pre1", status: "cancelled", external_reference: sub.id };
    charges = [approved(1), approved(2), approved(3)];
    charges[0].payment!.status = "charged_back";
    down = true;
    expect(await check()).toEqual({ checked: 0, failed: 1, remaining: 0 });
    down = false;
    expect(await check()).toEqual({ checked: 1, failed: 0, remaining: 0 });
    expect((await list("refunded")).payments).toMatchObject([{ id, status: "CHARGED_BACK" }]);
    expect((await list()).total).toBe(2);
    // Recién comprobada: no se vuelve a leer.
    expect((await check()).checked).toBe(0);
  });

  it("una devolución no se revierte con una lectura anterior", async () => {
    const sub = await prisma.businessSubscription.findFirstOrThrow();
    charges[0].payment!.status = "refunded";
    await recordBusinessPayments(sub);
    charges[0].payment!.status = "approved";
    await recordBusinessPayments(sub);
    expect((await list("refunded")).total).toBe(1);
  });
});
