import { expect, test } from "@playwright/test";
import { login } from "./helpers";

// Valores del seed demo para javier@demo.com (server/prisma/seed.ts).
test.describe("Portal de miembro", () => {
  test.beforeEach(async ({ page }) => {
    await login(page, "miembro");
  });

  test("ve su saldo de puntos y su nivel", async ({ page }) => {
    await expect(page.getByRole("heading", { name: "Hola, Javier" })).toBeVisible();
    await expect(page.getByText("SALDO ACUMULADO")).toBeVisible();
    await expect(page.getByText(/12,450\s*pts/).first()).toBeVisible();
    await expect(page.getByText("Bienvenido, Socio Gold")).toBeVisible();
    // La tarjeta de nivel usa la etiqueta legible, no el valor del enum.
    await expect(page.getByText("NIVEL GOLD", { exact: true })).toBeVisible();
    await expect(page.getByText("PRÓXIMO NIVEL")).toBeVisible();
    await expect(page.getByRole("heading", { name: "Recompensas con puntos" })).toBeVisible();
  });

  test("ve su billetera con código de miembro, nivel y cupones", async ({ page }) => {
    await page.getByRole("link", { name: /Billetera/ }).first().click();
    await expect(page).toHaveURL(/\/miembro\/dashboard\/billetera$/);
    await expect(page.getByRole("heading", { name: "Billetera digital" })).toBeVisible();
    await expect(page.getByText("EV-8829-XD1")).toBeVisible();
    await expect(page.getByText("Nivel Gold")).toBeVisible();
    await expect(page.getByText(/12,450\s*pts/)).toBeVisible();
    await expect(page.getByRole("heading", { name: "Cupones activos" })).toBeVisible();
    await expect(page.getByTestId("wallet-coupon").filter({ hasText: "10% en tu siguiente compra" })).toBeVisible();
  });
});
