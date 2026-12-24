import { expect, test } from "@playwright/test";
import { accounts, DEMO_PLAZA, login, loginHeadings, OTHER_PLAZA, PASSWORD } from "./helpers";

test.describe("Inicio y cierre de sesión", () => {
  test("miembro inicia y cierra sesión", async ({ page }) => {
    await login(page, "miembro");
    await expect(page.getByRole("heading", { name: "Hola, Javier" })).toBeVisible();
    await expect(page.getByTestId("plaza-name")).toHaveText("Plaza Alameda");

    await page.getByRole("link", { name: "Mi perfil: Javier" }).click();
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
    await expect(page.getByTestId("plaza-name")).toHaveText("Plaza Alameda");

    await page.getByRole("button", { name: "Cerrar sesión" }).click();
    await expect(page).toHaveURL(/\/comercio$/);
    await expect(page.getByRole("heading", { name: loginHeadings.comercio })).toBeVisible();

    await page.goto("/comercio/dashboard");
    await expect(page).toHaveURL(/\/comercio$/);
  });

  test("admin inicia y cierra sesión", async ({ page }) => {
    await login(page, "admin");
    await expect(page.getByRole("heading", { name: "Vista general" })).toBeVisible();
    await expect(page.getByTestId("plaza-name")).toHaveText("Plaza Alameda");

    // El perfil de la plaza: identificador y estado se muestran, pero no se editan.
    await page.getByRole("link", { name: "Perfil de la plaza" }).first().click();
    await expect(page.getByRole("heading", { name: "Perfil de la plaza" })).toBeVisible();
    await expect(page.getByText("plaza-alameda")).toBeVisible();
    await page.goto("/admin/dashboard");
    await expect(page.getByRole("heading", { name: "Vista general" })).toBeVisible();
    await page.getByRole("button", { name: "Cerrar sesión" }).click();
    await expect(page).toHaveURL(/\/admin$/);
    await expect(page.getByRole("heading", { name: loginHeadings.admin })).toBeVisible();

    await page.goto("/admin/dashboard");
    await expect(page).toHaveURL(/\/admin$/);
  });

  test("el mismo correo en otra plaza es otra cuenta, con su propio saldo", async ({ page }) => {
    await login(page, "miembro", accounts.miembro.email, OTHER_PLAZA);
    await expect(page.getByTestId("plaza-name")).toHaveText("Plaza Mirador");
    await expect(page.getByText("640", { exact: false }).first()).toBeVisible();

    // La plaza elegida se recuerda en este navegador; `?plaza=` la cambia.
    await page.getByRole("link", { name: /Mi perfil/ }).click();
    await page.getByRole("button", { name: "Cerrar sesión" }).click();
    await expect(page.getByLabel("Plaza")).toHaveValue(OTHER_PLAZA);
    await page.goto(`${accounts.miembro.path}?plaza=${DEMO_PLAZA}`);
    await expect(page.getByLabel("Plaza")).toHaveValue(DEMO_PLAZA);
  });

  test("una contraseña incorrecta no inicia sesión", async ({ page }) => {
    await page.goto(accounts.miembro.path);
    await page.getByLabel("Plaza").selectOption(DEMO_PLAZA);
    await page.getByLabel("Correo").fill(accounts.miembro.email);
    await page.getByLabel("Contraseña").fill(`${PASSWORD}-incorrecta`);
    const response = page.waitForResponse((r) => r.url().endsWith("/auth/login"));
    await page.getByRole("button", { name: "Ingresar" }).click();
    expect((await response).status()).toBe(401);
    await expect(page.getByRole("button", { name: "Ingresar" })).toBeEnabled();
    await expect(page).toHaveURL(/\/miembro$/);
  });
});
