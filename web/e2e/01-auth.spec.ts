import { expect, test } from "@playwright/test";
import { accounts, login, loginHeadings, PASSWORD } from "./helpers";

test.describe("Inicio y cierre de sesión", () => {
  test("miembro inicia y cierra sesión", async ({ page }) => {
    await login(page, "miembro");
    await expect(page.getByRole("heading", { name: "Hola, Javier" })).toBeVisible();

    await page.getByRole("button", { name: "Cerrar sesión" }).click();
    await expect(page).toHaveURL(/\/miembro$/);
    await expect(page.getByRole("heading", { name: loginHeadings.miembro })).toBeVisible();

    // La sesión ya no existe: el panel vuelve a pedir inicio de sesión.
    await page.goto("/miembro/dashboard");
    await expect(page).toHaveURL(/\/miembro$/);
  });

  test("comercio inicia y cierra sesión", async ({ page }) => {
    await login(page, "comercio");
    await expect(page.getByRole("heading", { name: "Resumen de métricas" })).toBeVisible();

    await page.getByTitle("Cerrar sesión").click();
    await expect(page).toHaveURL(/\/comercio$/);
    await expect(page.getByRole("heading", { name: loginHeadings.comercio })).toBeVisible();

    await page.goto("/comercio/dashboard");
    await expect(page).toHaveURL(/\/comercio$/);
  });

  test("admin inicia y cierra sesión", async ({ page }) => {
    await login(page, "admin");
    await expect(page.getByRole("heading", { name: "Registrar nueva plaza comercial" })).toBeVisible();

    await page.goto("/admin/dashboard");
    await expect(page.getByRole("heading", { name: "Vista general" })).toBeVisible();
    await page.getByTitle("Cerrar sesión").click();
    await expect(page).toHaveURL(/\/admin$/);
    await expect(page.getByRole("heading", { name: loginHeadings.admin })).toBeVisible();

    await page.goto("/admin/dashboard");
    await expect(page).toHaveURL(/\/admin$/);
  });

  test("una contraseña incorrecta no inicia sesión", async ({ page }) => {
    await page.goto(accounts.miembro.path);
    await page.getByLabel("Correo").fill(accounts.miembro.email);
    await page.getByLabel("Contraseña").fill(`${PASSWORD}-incorrecta`);
    const response = page.waitForResponse((r) => r.url().endsWith("/auth/login"));
    await page.getByRole("button", { name: "Ingresar" }).click();
    expect((await response).status()).toBe(401);
    await expect(page.getByRole("button", { name: "Ingresar" })).toBeEnabled();
    await expect(page).toHaveURL(/\/miembro$/);
  });
});
