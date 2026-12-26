import { expect, test } from "@playwright/test";
import { E2E_API_URL } from "./env";
import { login, PASSWORD } from "./helpers";

// Raíz Bienestar (retailer@demo.com) otorga 2 pts por peso. Se usa a Ana
// (EV-4471-QW2) para no alterar el saldo de Javier que validan otras pruebas.
const MEMBER_CODE = "EV-4471-QW2";
const FOLIO = "E2E-CAJA1-000123";

test.describe("Panel de comercio: registrar compra", () => {
  test.beforeEach(async ({ page }) => {
    await login(page, "comercio");
    await page.getByRole("link", { name: /Registrar compra/ }).first().click();
    await expect(page.getByRole("heading", { name: "Registrar compra" })).toBeVisible();
  });

  async function registerPurchase(page: import("@playwright/test").Page, folio: string) {
    await page.getByLabel("Código de socio").fill(MEMBER_CODE.toLowerCase());
    await page.getByLabel("Monto del ticket (MXN)").fill("150");
    await page.getByLabel("Folio del ticket (opcional)").fill(folio);
    await page.getByRole("button", { name: "Revisar compra" }).click();
    await expect(page.getByRole("heading", { name: "Confirma los datos del ticket" })).toBeVisible();
    await expect(page.getByText("+300 pts estimados")).toBeVisible();
    await page.getByRole("button", { name: "Confirmar y acreditar puntos" }).click();
  }

  test("registra una compra y rechaza el mismo folio", async ({ page }) => {
    await registerPurchase(page, FOLIO);
    await expect(page.getByRole("heading", { name: "Compra registrada" })).toBeVisible();
    await expect(page.getByText(`Ana García · ${MEMBER_CODE}`)).toBeVisible();
    await expect(page.getByRole("status").getByText("+300 pts acreditados")).toBeVisible();
    await expect(page.getByText(/Saldo total 2,400 pts/)).toBeVisible();

    await page.getByRole("button", { name: "Nueva compra" }).click();
    await expect(page.getByLabel("Código de socio")).toBeFocused();
    await registerPurchase(page, FOLIO.toLowerCase());
    await expect(page.getByRole("heading", { name: "No se acreditaron puntos" })).toBeVisible();
    await expect(page.getByRole("alert").filter({ hasText: "Ticket ya registrado" })).toBeVisible();
  });

  test("un código inexistente muestra error y no acredita", async ({ page }) => {
    await page.getByLabel("Código de socio").fill("EV-0000-ZZZ");
    await page.getByLabel("Monto del ticket (MXN)").fill("10");
    await page.getByRole("button", { name: "Revisar compra" }).click();
    await page.getByRole("button", { name: "Confirmar y acreditar puntos" }).click();
    await expect(page.getByRole("alert").filter({ hasText: "No encontramos al socio" })).toBeVisible();
  });
});

test("publica una promoción vigente hasta el final del día elegido y la pausa", async ({ page }) => {
  await login(page, "comercio");
  // La dirección anterior sigue llevando a la sección.
  await page.goto("/comercio/dashboard/promotions");
  await expect(page).toHaveURL(/\/comercio\/dashboard\/campanas\/?$/);
  await page.getByRole("link", { name: "Nueva promoción" }).click();
  await page.getByLabel("Título").fill("Té de cortesía E2E");
  await page.getByLabel("Qué recibe el socio").fill("1 té");
  await page.getByLabel("Costo en puntos").fill("90000");
  await page.getByLabel("Descripción").fill("En la compra de un pan.");
  await page.getByLabel("Termina").fill("2031-05-20");
  await page.getByRole("button", { name: "Publicar promoción" }).click();
  await expect(page.getByRole("heading", { name: "Té de cortesía E2E" })).toBeVisible();
  await expect(page.getByText("20 may 2031 · 90,000 pts")).toBeVisible();
  await page.getByRole("button", { name: "Pausar" }).click();
  await expect(page.getByRole("button", { name: "Reactivar" })).toBeVisible();
  await page.getByRole("link", { name: "Campañas" }).first().click();
  await expect(page.getByRole("row").filter({ hasText: "Té de cortesía E2E" })).toContainText("Pausada");
});

test("un comercio desactivado cierra la sesión del locatario y muestra el motivo", async ({ page, request }) => {
  // Its own store and retailer, so the demo store used by other tests is not touched.
  const admin = await request.post(`${E2E_API_URL}/admin/auth/login`, { data: { email: "admin@demo.com", password: PASSWORD } });
  const adminAuth = { Authorization: `Bearer ${(await admin.json()).token}` };
  const created = await request.post(`${E2E_API_URL}/admin/stores`, {
    headers: adminAuth,
    data: { name: "Tienda Pausada", category: "Hogar", retailer: { name: "Responsable Pausada", email: "pausada.e2e@demo.com" } },
  });
  expect(created.status()).toBe(201);
  const { id: storeId, temporaryPassword } = await created.json();
  const first = await request.post(`${E2E_API_URL}/retailer/auth/login`, { data: { email: "pausada.e2e@demo.com", password: temporaryPassword } });
  const changed = await request.post(`${E2E_API_URL}/retailer/auth/password`, {
    headers: { Authorization: `Bearer ${(await first.json()).token}` },
    data: { currentPassword: temporaryPassword, newPassword: "pausada-2026" },
  });
  expect(changed.status()).toBe(200);

  await page.goto("/comercio");
  await page.getByLabel("Correo").fill("pausada.e2e@demo.com");
  await page.getByLabel("Contraseña").fill("pausada-2026");
  await page.getByRole("button", { name: "Ingresar" }).click();
  await expect(page).toHaveURL(/\/comercio\/dashboard$/);

  // Espera las consultas del panel: si una llegara ya con el local desactivado, cerraría la
  // sesión antes de recargar y la recarga perdería el motivo.
  await expect(page.getByRole("heading", { name: "Resumen de métricas" })).toBeVisible();
  await page.waitForLoadState("networkidle");
  const off = await request.patch(`${E2E_API_URL}/admin/stores/${storeId}`, { headers: adminAuth, data: { active: false } });
  expect(off.status()).toBe(200);
  // The next request of the open panel is refused and the session closes.
  await page.reload();
  await expect(page).toHaveURL(/\/comercio$/);
  await expect(page.getByRole("alert").filter({ hasText: "Tu local está desactivado. Comunícate con la administración de tu plaza." })).toBeVisible();
  // Signing in again is refused with the same reason until the store is reactivated.
  await page.getByLabel("Correo").fill("pausada.e2e@demo.com");
  await page.getByLabel("Contraseña").fill("pausada-2026");
  await page.getByRole("button", { name: "Ingresar" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "Tu local está desactivado" }).first()).toBeVisible();
  await expect(page).toHaveURL(/\/comercio$/);
});
