import { expect, test } from "@playwright/test";
import { login } from "./helpers";

test.describe("Portal de administración", () => {
  test.beforeEach(async ({ page }) => {
    await login(page, "admin");
  });

  test("abre el dashboard", async ({ page }) => {
    await page.goto("/admin/dashboard");
    await expect(page.getByRole("heading", { name: "Vista General" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Ranking de Locatarios" })).toBeVisible();
  });

  test("abre las métricas del Asistente", async ({ page }) => {
    await page.goto("/admin/dashboard");
    await page.getByRole("link", { name: /Asistente/ }).first().click();
    await expect(page.getByRole("heading", { name: "Asistente Loyvanta" })).toBeVisible();
    await page.getByRole("link", { name: /MÉTRICAS DEL ASISTENTE/ }).click();
    await expect(page).toHaveURL(/\/admin\/dashboard\/asistente\/metricas$/);
    await expect(page.getByRole("heading", { name: "Métricas del Asistente" })).toBeVisible();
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
});

test("el Asistente del miembro también muestra 'no disponible'", async ({ page }) => {
  await login(page, "miembro");
  await page.goto("/miembro/dashboard/asistente");
  await page.getByRole("textbox", { name: "Pregunta para el asistente" }).fill("¿Cuántos puntos tengo?");
  await page.getByRole("button", { name: "ENVIAR" }).click();
  await expect(page.getByText("El asistente aún no está disponible")).toBeVisible();
});
