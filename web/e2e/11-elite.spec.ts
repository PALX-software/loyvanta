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
      expect(request.postDataJSON()).toEqual({ plan: "PRO", period: "ANNUAL", payerEmail: "pagos@ejemplo.com" });
      // La respuesta se pierde, pero el pago sí quedó hecho.
      subscription = { plan: "PRO", planName: "Plan Pro", period: "ANNUAL", total: 684.4, status: "ACTIVE", currentPeriodEnd: "2099-01-24T18:00:00Z", cancelAtPeriodEnd: false, checkoutUrl: null };
      return route.abort();
    }
    if (request.url().endsWith("/cancel")) subscription = { ...subscription, cancelAtPeriodEnd: true };
    return route.fulfill({
      headers: cors,
      json: { available: true, payerEmail: "pagos@ejemplo.com", subscription, plans: [{ id: "BASICO", name: "Plan Básico", monthly: price, annual: price }, { id: "PRO", name: "Plan Pro", monthly: price, annual: price }] },
    });
  });
  await login(page, "comercio");
  await page.goto("/comercio/dashboard/elite");
  await page.getByRole("button", { name: "Elegir Plan Pro" }).click();
  await page.getByRole("button", { name: "Anual" }).click();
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
