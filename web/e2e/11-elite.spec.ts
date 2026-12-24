import { expect, test } from "@playwright/test";
import { login } from "./helpers";

// La suite corre sin credenciales de Mercado Pago: la contratación está apagada, como en
// producción mientras no se active. El cobro se prueba en server/test/businessElite.test.ts.
for (const { role, path, plans } of [
  { role: "comercio", path: "/comercio/dashboard/elite", plans: [["Plan Básico", "$290 MXN al mes + IVA"], ["Plan Pro", "$590 MXN al mes + IVA"]] },
  { role: "admin", path: "/admin/dashboard/elite", plans: [["Plan Plaza", "$1,990 MXN al mes + IVA"]] },
] as const) {
  test(`${role}: ve sus planes de Loyvanta Elite y no puede pagar mientras esté apagado`, async ({ page }) => {
    await login(page, role);
    await page.getByRole("link", { name: "Loyvanta Elite" }).first().click();
    await expect(page).toHaveURL(new RegExp(`${path}$`));
    await expect(page.getByText("Desde este portal no se hace ningún cobro.")).toBeVisible();
    for (const [name, price] of plans) {
      await expect(page.getByRole("heading", { name })).toBeVisible();
      await expect(page.getByText(price)).toBeVisible();
    }
    await expect(page.getByRole("heading", { level: 3 })).toHaveCount(plans.length);
    await page.getByRole("button", { name: "Anual" }).click();
    await expect(page.getByText(/al año \+ IVA/).first()).toBeVisible();
    await expect(page.getByRole("button", { name: /Contratar|Elegir|Cancelar suscripción/ })).toHaveCount(0);
  });
}

const cors = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*" };

test("comercio: con la contratación abierta, un pago sin confirmar permite actualizar y uno pagado se cancela", async ({ page }) => {
  const price = { base: 590, total: 684.4 };
  let subscription: object | null = null;
  await page.route(/\/retailer\/elite(\/checkout|\/cancel)?$/, async (route) => {
    const request = route.request();
    if (request.method() === "OPTIONS") return route.fulfill({ status: 204, headers: cors });
    if (request.url().endsWith("/checkout")) {
      expect(request.postDataJSON()).toEqual({ plan: "PRO", period: "ANNUAL", payerEmail: "pagos@ejemplo.com", acceptedTerms: "1" });
      // La respuesta se pierde, pero el pago sí quedó hecho.
      subscription = { plan: "PRO", planName: "Plan Pro", period: "ANNUAL", total: 684.4, status: "ACTIVE", currentPeriodEnd: "2099-01-24T18:00:00Z", cancelAtPeriodEnd: false, checkoutUrl: null };
      return route.abort();
    }
    if (request.url().endsWith("/cancel")) subscription = { ...subscription, cancelAtPeriodEnd: true };
    return route.fulfill({
      headers: cors,
      json: { available: true, payerEmail: "pagos@ejemplo.com", terms: { version: "1", url: "https://loyvanta.example/condiciones" }, subscription, plans: [{ id: "BASICO", name: "Plan Básico", monthly: price, annual: price }, { id: "PRO", name: "Plan Pro", monthly: price, annual: price }] },
    });
  });
  await login(page, "comercio");
  await page.goto("/comercio/dashboard/elite");
  await page.getByRole("button", { name: "Elegir Plan Pro" }).click();
  await page.getByRole("button", { name: "Anual" }).click();
  const consent = page.getByRole("checkbox", { name: /Autorizo a Loyvanta a cobrar \$684.40 MXN al año/ });
  await expect(consent).not.toBeChecked();
  await consent.check();
  // Al cambiar lo que se cobra, la autorización se pide de nuevo.
  await page.getByRole("button", { name: "Mensual" }).click();
  await expect(page.getByRole("checkbox", { name: /al mes/ })).not.toBeChecked();
  await page.getByRole("button", { name: "Anual" }).click();
  await consent.check();
  await page.getByRole("button", { name: "Contratar Plan Pro" }).click();
  await expect(page.getByText(/No pudimos confirmar la operación/)).toBeVisible();
  await page.getByRole("button", { name: "Actualizar estado" }).click();
  await expect(page.getByText("Se renueva el 24 de enero de 2099")).toBeVisible();
  await expect(page.getByRole("button", { name: /Contratar/ })).toHaveCount(0);
  await expect(page.getByText(/Para cambiar de plan, cancela el actual/)).toBeVisible();

  await page.getByRole("button", { name: "Cancelar suscripción" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Cancelar suscripción" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Cancelaste tu suscripción. No se harán más cobros." })).toBeVisible();
  await expect(page.getByText("Conservas el plan hasta el 24 de enero de 2099")).toBeVisible();
});

test("comercio: sin Plan Pro, las analíticas muestran lo básico y llevan a los planes", async ({ page }) => {
  await page.route(/\/retailer\/analytics$/, async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, json: { ...(await response.json()), repeatCustomers: null, repeatRate: null, weeklyVisits: null } });
  });
  await login(page, "comercio");
  await expect(page.getByText("Clientes únicos", { exact: true })).toBeVisible();
  await expect(page.getByText("Clientes recurrentes")).toHaveCount(0);
  await page.getByRole("link", { name: "Ver Plan Pro" }).click();
  await expect(page).toHaveURL(/\/comercio\/dashboard\/elite$/);
});

test("comercio: guarda sus datos fiscales y ve el estado de cada factura", async ({ page }) => {
  const options = {
    regimes: [
      { id: "601", name: "General de Ley Personas Morales", fisica: false, moral: true, expenses: true },
      { id: "605", name: "Sueldos y Salarios", fisica: true, moral: false, expenses: false },
      { id: "612", name: "Actividades Empresariales y Profesionales", fisica: true, moral: false, expenses: true },
    ],
    uses: [{ id: "G03", name: "Gastos en general" }, { id: "S01", name: "Sin efectos fiscales" }],
  };
  const payment = { planName: "Plan Pro", status: "APPROVED", base: 590, iva: 94.4, total: 684.4, invoiceUuid: null };
  const payments = [
    { ...payment, id: "2", paidAt: "2027-02-24T18:00:00Z" },
    { ...payment, id: "1", paidAt: "2027-01-24T18:00:00Z", invoiceUuid: "6F9619FF-8B86-D011-B42D-00CF4FC964FF" },
  ];
  const price = { base: 590, total: 684.4 };
  const subscription = { plan: "PRO", planName: "Plan Pro", period: "MONTHLY", total: 684.4, status: "ACTIVE", currentPeriodEnd: "2099-01-24T18:00:00Z", cancelAtPeriodEnd: false, checkoutUrl: null };
  await page.route(/\/retailer\/elite$/, (route) =>
    route.fulfill({ headers: cors, json: { available: true, terms: null, payerEmail: "a@b.mx", subscription, plans: [{ id: "PRO", name: "Plan Pro", monthly: price, annual: price }] } }));
  await page.route(/\/retailer\/elite\/billing(\/profile)?$/, (route) => {
    const request = route.request();
    if (request.method() === "OPTIONS") return route.fulfill({ status: 204, headers: cors });
    const profile = request.method() === "PUT" ? request.postDataJSON() : null;
    return route.fulfill({ headers: cors, json: { profile, payments, options } });
  });
  await login(page, "comercio");
  await page.goto("/comercio/dashboard/elite");

  await page.getByLabel("RFC").fill("gode561231gr8");
  // Persona física: no se ofrecen regímenes de persona moral, y sueldos no admite gastos.
  const regime = page.getByLabel("Régimen fiscal");
  await expect(regime.getByRole("option", { name: /601/ })).toHaveCount(0);
  await regime.selectOption("605");
  await expect(page.getByLabel("Uso de la factura")).toHaveValue("S01");
  await regime.selectOption("612");
  await page.getByLabel("Nombre o razón social").fill("ESTEBAN GODINEZ");
  await page.getByLabel("Código postal de tu domicilio fiscal").fill("72023");
  await page.getByLabel("Correo para recibir la factura").fill("facturas@ejemplo.com");
  await page.getByRole("button", { name: "Guardar datos fiscales" }).click();
  await expect(page.getByText("Guardamos tus datos fiscales.")).toBeVisible();
  await expect(page.getByText("GODE561231GR8")).toBeVisible();
  await expect(page.getByText("Factura pendiente")).toHaveCount(1);
  await expect(page.getByText("Facturado", { exact: true })).toHaveCount(1);
});
