import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { E2E_API_URL } from "./env";
import { login, PASSWORD } from "./helpers";

// Límites diarios antifraude (valores por defecto: 50,000 pts por miembro y tienda al día).
// Atelier Wellness (retailer@demo.com) otorga 2 pts por peso, así que un ticket de
// $30,000 son 60,000 pts y supera el límite de la tienda. Se usa a Ana (EV-4471-QW2)
// para no alterar el saldo de Javier. Corre después de las demás pruebas de compras.
const MEMBER = { email: "ana@demo.com", code: "EV-4471-QW2" };
const AWARD = "**/retailer/points/award";
const LIMIT_MESSAGE = "alcanzó el límite diario de puntos por compras en esta tienda";
const LIMIT_KIND = "Límite diario de puntos en tienda";

async function memberPoints(request: APIRequestContext) {
  const auth = await request.post(`${E2E_API_URL}/auth/login`, { data: { email: MEMBER.email, password: PASSWORD } });
  expect(auth.ok()).toBeTruthy();
  const { token } = await auth.json();
  const wallet = await request.get(`${E2E_API_URL}/wallet`, { headers: { Authorization: `Bearer ${token}` } });
  expect(wallet.ok()).toBeTruthy();
  return (await wallet.json()).points as number;
}

async function reviewPurchase(page: Page, amount: string) {
  await login(page, "comercio");
  await page.getByRole("link", { name: /Registrar compra/ }).first().click();
  await page.getByLabel("Código de miembro").fill(MEMBER.code);
  await page.getByLabel("Monto del ticket (MXN)").fill(amount);
  await page.getByRole("button", { name: "Revisar compra" }).click();
  await expect(page.getByRole("heading", { name: "Confirma los datos del ticket" })).toBeVisible();
}

test.describe.configure({ mode: "serial" });

test.describe("Registrar compra: límite diario", () => {
  test("una compra que supera el límite diario muestra el mensaje y no acredita", async ({ page, request }) => {
    const before = await memberPoints(request);
    await reviewPurchase(page, "30000");
    await page.getByRole("button", { name: "Confirmar y acreditar puntos" }).click();
    await expect(page.getByRole("heading", { name: "No se acreditaron puntos" })).toBeVisible();
    await expect(page.getByRole("alert").filter({ hasText: LIMIT_MESSAGE })).toBeVisible();
    await expect(page.getByRole("button", { name: "Reintentar registro" })).toHaveCount(0);
    expect(await memberPoints(request)).toBe(before);
  });

  test("el límite diario al reintentar es definitivo y el reintento usa la misma clave", async ({ page, request }) => {
    const before = await memberPoints(request);
    const keys: string[] = [];
    let call = 0;
    await page.route(AWARD, async (route) => {
      keys.push((await route.request().headerValue("idempotency-key")) ?? "");
      call += 1;
      // The first attempt never reaches the API; the retry gets the real 409 DAILY_LIMIT.
      if (call === 1) return route.abort("failed");
      return route.continue();
    });

    await reviewPurchase(page, "26000");
    await page.getByRole("button", { name: "Confirmar y acreditar puntos" }).click();
    await expect(page.getByRole("heading", { name: "Registro sin confirmar" })).toBeVisible();
    await page.getByRole("button", { name: "Reintentar registro" }).click();
    await expect(page.getByRole("heading", { name: "No se acreditaron puntos" })).toBeVisible();
    await expect(page.getByRole("alert").filter({ hasText: LIMIT_MESSAGE })).toBeVisible();
    await expect(page.getByRole("button", { name: "Reintentar registro" })).toHaveCount(0);

    expect(keys).toHaveLength(2);
    expect(keys[0]).not.toBe("");
    expect(new Set(keys).size).toBe(1);
    expect(await memberPoints(request)).toBe(before);
  });
});

test.describe("Portal de administración: alertas", () => {
  test.beforeEach(async ({ page }) => {
    await login(page, "admin");
    await page.goto("/admin/dashboard");
    await page.getByRole("link", { name: /Alertas/ }).first().click();
    await expect(page).toHaveURL(/\/admin\/dashboard\/alertas$/);
    await expect(page.getByRole("heading", { name: "Alertas de actividad" })).toBeVisible();
  });

  test("muestra la alerta del límite, sin datos personales, y permite marcarla revisada", async ({ page }) => {
    const filters = page.getByRole("group", { name: "Filtrar alertas" });
    await filters.getByRole("button", { name: "Revisadas" }).click();
    await expect(page.getByText("No hay alertas en esta vista.")).toBeVisible();

    await filters.getByRole("button", { name: /Pendientes/ }).click();
    // The cashier retried the same day: still a single limit alert for this member and store.
    const limitRows = page.getByRole("row").filter({ hasText: LIMIT_KIND }).filter({ hasText: MEMBER.code });
    await expect(limitRows).toHaveCount(1);
    await expect(limitRows).toContainText("Atelier Wellness");
    await expect(limitRows).toContainText("Intentó 60,000 pts");
    await expect(limitRows).toContainText("límite 50,000");
    await expect(page.getByText("Ana García")).toHaveCount(0);
    await expect(page.getByText(MEMBER.email)).toHaveCount(0);

    await limitRows.getByRole("button", { name: "Marcar como revisada" }).click();
    await expect(limitRows).toHaveCount(0);

    await filters.getByRole("button", { name: "Revisadas" }).click();
    const reviewed = page.getByRole("row").filter({ hasText: LIMIT_KIND }).filter({ hasText: MEMBER.code });
    await expect(reviewed).toHaveCount(1);
    await expect(reviewed.getByRole("button", { name: "Volver a marcar como pendiente" })).toHaveText("Revisada");

    await reviewed.getByRole("button", { name: "Volver a marcar como pendiente" }).click();
    await expect(page.getByText("No hay alertas en esta vista.")).toBeVisible();
    await filters.getByRole("button", { name: /Pendientes/ }).click();
    await expect(limitRows).toHaveCount(1);
  });

  test("si la carga falla muestra el error y permite reintentar", async ({ page }) => {
    let fail = true;
    await page.route("**/admin/fraud-alerts?*", (route) =>
      fail
        ? route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ error: "Error interno" }) })
        : route.continue()
    );
    await page.getByRole("group", { name: "Filtrar alertas" }).getByRole("button", { name: "Todas" }).click();
    const failure = page.getByRole("alert").filter({ hasText: "No pudimos cargar las alertas." });
    await expect(failure).toBeVisible();
    fail = false;
    await failure.getByRole("button", { name: "Reintentar" }).click();
    await expect(page.getByRole("row").filter({ hasText: LIMIT_KIND }).first()).toBeVisible();
  });
});
