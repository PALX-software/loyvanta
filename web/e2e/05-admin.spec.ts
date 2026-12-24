import { expect, test } from "@playwright/test";
import { login } from "./helpers";

test.describe("Portal de administración", () => {
  test.beforeEach(async ({ page }) => {
    await login(page, "admin");
  });

  test("abre el dashboard", async ({ page }) => {
    await page.goto("/admin/dashboard");
    await expect(page.getByRole("heading", { name: "Vista general" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Ranking de locatarios" })).toBeVisible();
  });

  test("filtra los locatarios por nivel", async ({ page }) => {
    await page.goto("/admin/dashboard/locatarios");
    await expect(page.getByRole("heading", { name: "Café La Ceiba" })).toBeVisible();
    await page.getByRole("checkbox", { name: "Nivel 3" }).check();
    await expect(page.getByRole("heading", { name: "Taller Digital" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Café La Ceiba" })).toHaveCount(0);
    await expect(page.getByRole("status")).toHaveText(/^Mostrando 1 de /);
  });

  test("abre las métricas del Asistente", async ({ page }) => {
    await page.goto("/admin/dashboard");
    await page.getByRole("link", { name: /Asistente/ }).first().click();
    await expect(page.getByRole("heading", { name: "Asistente Loyvanta" })).toBeVisible();
    await page.getByRole("link", { name: /métricas del asistente/ }).click();
    await expect(page).toHaveURL(/\/admin\/dashboard\/asistente\/metricas$/);
    await expect(page.getByRole("heading", { name: "Métricas del asistente" })).toBeVisible();
    await expect(page.getByRole("group", { name: "Periodo" })).toBeVisible();
    await expect(page.getByText("Tasa de error")).toBeVisible();
  });

  test("el Asistente muestra 'no disponible' sin ANTHROPIC_API_KEY", async ({ page }) => {
    await page.goto("/admin/dashboard/asistente");
    const question = page.getByRole("textbox", { name: "Pregunta para el asistente" });
    await question.fill("¿Cómo se distribuyen los socios por nivel?");
    await page.getByRole("button", { name: "ENVIAR" }).click();
    await expect(page.getByText("El asistente aún no está disponible")).toBeVisible();
    // La pregunta vuelve al campo para reintentar.
    await expect(question).toHaveValue("¿Cómo se distribuyen los socios por nivel?");
  });
  test("da de alta un locatario con contraseña temporal generada por la API", async ({ page }) => {
    await page.goto("/admin/dashboard/locatarios/nuevo");
    await page.getByLabel("Nombre comercial").fill("Florería Prueba");
    await page.getByLabel("Nombre del representante").fill("Responsable Florería");
    await page.getByLabel("Correo profesional").fill("floreria.e2e@demo.com");
    await page.getByRole("button", { name: "Registrar locatario" }).click();
    const temporary = page.getByTestId("retailer-temporary-password");
    await expect(temporary).toBeVisible();
    const password = (await temporary.textContent())?.trim() ?? "";
    expect(password).toHaveLength(20);

    // The retailer must replace it on the first sign-in.
    const retailerPage = await page.context().newPage();
    await retailerPage.goto("/comercio");
    await retailerPage.getByLabel("Correo").fill("floreria.e2e@demo.com");
    await retailerPage.getByLabel("Contraseña").fill(password);
    await retailerPage.getByRole("button", { name: "Ingresar" }).click();
    await expect(retailerPage).toHaveURL(/\/comercio\/contrasena$/);
    await retailerPage.getByLabel("Contraseña temporal").fill(password);
    await retailerPage.getByLabel(/^Contraseña nueva/).fill("corta");
    await retailerPage.getByLabel("Confirma la contraseña nueva").fill("corta");
    await retailerPage.getByRole("button", { name: "Guardar contraseña" }).click();
    await expect(retailerPage.locator("#change-password-error")).toContainText("al menos 8");
    await expect(retailerPage.getByLabel(/^Contraseña nueva/)).toHaveAttribute("aria-invalid", "true");
    await expect(retailerPage.getByLabel(/^Contraseña nueva/)).toHaveAttribute("aria-describedby", "change-password-error");
    await retailerPage.getByLabel(/^Contraseña nueva/).fill("floreria-2026");
    await retailerPage.getByLabel("Confirma la contraseña nueva").fill("floreria-2026");
    await retailerPage.getByRole("button", { name: "Guardar contraseña" }).click();
    await expect(retailerPage).toHaveURL(/\/comercio\/dashboard$/);
  });
});

test("el Asistente del miembro también muestra 'no disponible'", async ({ page }) => {
  await login(page, "miembro");
  await page.goto("/miembro/dashboard/asistente");
  await page.getByRole("textbox", { name: "Pregunta para el asistente" }).fill("¿Cuántos puntos tengo?");
  await page.getByRole("button", { name: "ENVIAR" }).click();
  await expect(page.getByText("El asistente aún no está disponible")).toBeVisible();
});
