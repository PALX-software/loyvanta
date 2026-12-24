import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { E2E_API_URL } from "./env";
import { login, PASSWORD, DEMO_PLAZA } from "./helpers";

// Límites diarios antifraude, medidos en pesos gastados (por defecto $150,000 MXN por socio y
// tienda al día y $300,000 en la plaza), sin importar la tasa de la tienda.
// Raíz Bienestar (retailer@demo.com) otorga 2 pts por peso: un ticket de $30,000 son
// 60,000 pts y se acredita; el límite se alcanza al pasar de $150,000 en el día.
// Se usa a Ana (EV-4471-QW2) para no alterar el saldo de Javier. Corre después de las
// demás pruebas de compras (que suman unos cientos de pesos de Ana en esta tienda).
const MEMBER = { email: "ana@demo.com", code: "EV-4471-QW2" };
const AWARD = "**/retailer/points/award";
const LIMIT_MESSAGE =
  "Este socio alcanzó el límite diario de compras con puntos. Si es un error, contacta a la administración de la plaza.";
const LIMIT_KIND = "Límite diario de compras en un local";

async function memberPoints(request: APIRequestContext) {
  const auth = await request.post(`${E2E_API_URL}/auth/login`, { data: { plazaSlug: DEMO_PLAZA, email: MEMBER.email, password: PASSWORD } });
  expect(auth.ok()).toBeTruthy();
  const { token } = await auth.json();
  const wallet = await request.get(`${E2E_API_URL}/wallet`, { headers: { Authorization: `Bearer ${token}` } });
  expect(wallet.ok()).toBeTruthy();
  return (await wallet.json()).points as number;
}

async function reviewPurchase(page: Page, amount: string) {
  await login(page, "comercio");
  await page.getByRole("link", { name: /Registrar compra/ }).first().click();
  await fillPurchase(page, amount);
}

async function fillPurchase(page: Page, amount: string) {
  await page.getByLabel("Código de socio").fill(MEMBER.code);
  await page.getByLabel("Monto del ticket (MXN)").fill(amount);
  await page.getByRole("button", { name: "Revisar compra" }).click();
  await expect(page.getByRole("heading", { name: "Confirma los datos del ticket" })).toBeVisible();
}

test.describe.configure({ mode: "serial" });

test.describe("Registrar compra: límite diario", () => {
  test("los tickets grandes que la caja permite se acreditan completos", async ({ page, request }) => {
    const before = await memberPoints(request);
    await reviewPurchase(page, "30000");
    await page.getByRole("button", { name: "Confirmar y acreditar puntos" }).click();
    await expect(page.getByRole("heading", { name: "Compra registrada" })).toBeVisible();
    await expect(page.getByRole("status").getByText("+60,000 pts acreditados")).toBeVisible();

    await page.getByRole("button", { name: "Nueva compra" }).click();
    await fillPurchase(page, "100000");
    await page.getByRole("button", { name: "Confirmar y acreditar puntos" }).click();
    await expect(page.getByRole("heading", { name: "Compra registrada" })).toBeVisible();
    await expect(page.getByRole("status").getByText("+200,000 pts acreditados")).toBeVisible();
    expect(await memberPoints(request)).toBe(before + 260_000);
  });

  test("una compra que supera el límite diario muestra el mensaje y no acredita", async ({ page, request }) => {
    const before = await memberPoints(request);
    // $130,000 ya registrados hoy en esta tienda: $25,000 más superan los $150,000.
    await reviewPurchase(page, "25000");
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
    // On a phone the table is drawn as cards but keeps its rows and columns.
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(page.getByRole("columnheader", { name: "Detalle" })).toHaveCount(1);
    // The cashier retried the same day: still a single limit alert for this member and store.
    const limitRows = page.getByRole("row").filter({ hasText: LIMIT_KIND }).filter({ hasText: MEMBER.code });
    await expect(limitRows).toHaveCount(1);
    await expect(limitRows).toContainText("Raíz Bienestar");
    await expect(limitRows).toContainText("Intentó $25,000.00 MXN");
    await expect(limitRows).toContainText("límite $150,000.00");
    await expect(page.getByText("Ana García")).toHaveCount(0);
    await expect(page.getByText(MEMBER.email)).toHaveCount(0);

    await limitRows.getByRole("button", { name: "Marcar revisada" }).click();
    await expect(limitRows).toHaveCount(0);

    await filters.getByRole("button", { name: "Revisadas" }).click();
    const reviewed = page.getByRole("row").filter({ hasText: LIMIT_KIND }).filter({ hasText: MEMBER.code });
    await expect(reviewed).toHaveCount(1);
    await expect(reviewed.getByText("Revisada", { exact: true })).toBeVisible();

    await expect(reviewed).toContainText("Revisada por admin@demo.com");

    await reviewed.getByRole("button", { name: "Marcar pendiente" }).click();
    await expect(page.getByText("No hay alertas en esta vista.")).toBeVisible();
    await filters.getByRole("button", { name: /Pendientes/ }).click();
    await expect(limitRows).toHaveCount(1);
    // Reopening keeps who reviewed it before.
    await expect(limitRows).toContainText("Reabierta por admin@demo.com");
    await expect(limitRows).toContainText("Revisada por admin@demo.com");
  });

  test("si la página actual ya no existe tras recargar, vuelve a la última", async ({ page }) => {
    const alert = (i: number) => ({
      id: `fake-${i}`,
      kind: "BURST",
      detail: { purchases: 4, windowMinutes: 10, threshold: 3 },
      createdAt: new Date().toISOString(),
      reviewedAt: null,
      reviewedBy: null,
      history: [],
      store: { id: "s", name: "Tienda simulada" },
      member: { id: "m", memberCode: `EV-FAKE-${i}` },
    });
    // Page 1 shows 20 of 21 alerts; by the time page 2 loads, one was reviewed elsewhere.
    let total = 21;
    await page.route("**/admin/fraud-alerts?*", (route) => {
      const requested = Number(new URL(route.request().url()).searchParams.get("page"));
      if (requested === 2) total = 20;
      const items = requested === 1 ? Array.from({ length: 20 }, (_, i) => alert(i)) : [];
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ page: requested, pageSize: 20, total, open: total, items }),
      });
    });
    await page.getByRole("group", { name: "Filtrar alertas" }).getByRole("button", { name: "Todas" }).click();
    await expect(page.getByText("de 2 · 21 alertas")).toBeVisible();
    await page.getByRole("button", { name: "Siguiente" }).click();
    await expect(page.getByText("de 1 · 20 alertas")).toBeVisible();
    await expect(page.getByRole("row").filter({ hasText: "EV-FAKE-0" })).toHaveCount(1);
    await expect(page.getByText("No hay alertas en esta vista.")).toHaveCount(0);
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
