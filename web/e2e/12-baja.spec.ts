import { expect, test } from "@playwright/test";
import { login, OTHER_PLAZA, PASSWORD } from "./helpers";

test("un socio elimina su cuenta desde su perfil", async ({ page, request }) => {
  const email = "baja.e2e@demo.com";
  const api = process.env.E2E_API_URL ?? "http://127.0.0.1:4100";
  await request.post(`${api}/auth/register`, { data: { plazaSlug: OTHER_PLAZA, name: "Bruno Baja", email, password: PASSWORD } });
  await login(page, "miembro", email, OTHER_PLAZA);
  await page.getByRole("link", { name: "Perfil" }).first().click();
  await page.getByRole("button", { name: "Eliminar mi cuenta" }).click();

  const dialog = page.getByRole("dialog");
  const password = dialog.getByLabel("Escribe tu contraseña para confirmar");
  await password.fill("incorrecta");
  await dialog.getByRole("button", { name: "Sí, eliminar" }).click();
  await expect(dialog.getByRole("alert")).toHaveText("La contraseña no es correcta.");
  await password.fill(PASSWORD);
  await dialog.getByRole("button", { name: "Sí, eliminar" }).click();
  await expect(dialog.getByRole("heading", { name: "Tu cuenta se eliminó" })).toBeVisible();
  await dialog.getByRole("button", { name: "Salir" }).click();
  await expect(page).toHaveURL(/\/miembro$/);

  await page.getByLabel("Plaza").selectOption(OTHER_PLAZA);
  await page.getByLabel("Correo").fill(email);
  await page.getByLabel("Contraseña").fill(PASSWORD);
  await page.getByRole("button", { name: "Ingresar" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "Correo o contraseña incorrectos" })).toBeVisible();
});

test("la página pública explica cómo eliminar la cuenta", async ({ page }) => {
  await page.goto("/eliminar-cuenta");
  await expect(page.getByRole("heading", { level: 1, name: "Eliminar tu cuenta de socio" })).toBeVisible();
  await page.getByRole("link", { name: "Entrar a mi cuenta" }).click();
  await expect(page).toHaveURL(/\/miembro$/);
});
