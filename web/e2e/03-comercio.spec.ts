import { expect, test } from "@playwright/test";
import { login } from "./helpers";

// Atelier Wellness (retailer@demo.com) otorga 2 pts por peso. Se usa a Ana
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
    await page.getByLabel("Código de miembro").fill(MEMBER_CODE.toLowerCase());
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
    await registerPurchase(page, FOLIO.toLowerCase());
    await expect(page.getByRole("heading", { name: "No se acreditaron puntos" })).toBeVisible();
    await expect(page.getByRole("alert").filter({ hasText: "Ticket ya registrado" })).toBeVisible();
  });

  test("un código inexistente muestra error y no acredita", async ({ page }) => {
    await page.getByLabel("Código de miembro").fill("EV-0000-ZZZ");
    await page.getByLabel("Monto del ticket (MXN)").fill("10");
    await page.getByRole("button", { name: "Revisar compra" }).click();
    await page.getByRole("button", { name: "Confirmar y acreditar puntos" }).click();
    await expect(page.getByRole("alert").filter({ hasText: "No encontramos al miembro" })).toBeVisible();
  });
});
