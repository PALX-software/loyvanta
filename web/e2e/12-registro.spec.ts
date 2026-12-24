import { expect, test } from "@playwright/test";
import { login, OTHER_PLAZA, PASSWORD } from "./helpers";

test("una persona se registra como socio desde la web y vuelve a entrar", async ({ page }) => {
  const email = "nueva.e2e@demo.com";
  await page.goto("/miembro");
  await page.getByRole("link", { name: "Crea tu cuenta gratis" }).click();
  await expect(page.getByRole("heading", { name: "Crea tu cuenta de socio" })).toBeVisible();
  const submit = page.getByRole("button", { name: "Crear cuenta" });
  await submit.click();
  await expect(page.getByRole("alert").filter({ hasText: "Elige tu plaza" })).toBeVisible();

  await page.getByLabel("Plaza").selectOption(OTHER_PLAZA);
  await page.getByLabel("Nombre completo").fill("Nadia Prueba");
  await page.getByLabel("Correo").fill(email);
  await page.getByLabel(/^Contraseña/).fill(PASSWORD);
  await submit.click();
  await expect(page).toHaveURL(/\/miembro\/dashboard$/);
  await expect(page.getByRole("heading", { name: "Hola, Nadia" })).toBeVisible();

  // Otra cuenta con el mismo correo en la misma plaza no se crea.
  await page.goto(`/miembro/registro?plaza=${OTHER_PLAZA}`);
  await expect(page.getByLabel("Plaza")).toHaveValue(OTHER_PLAZA);
  await page.getByLabel("Nombre completo").fill("Nadia Prueba");
  await page.getByLabel("Correo").fill(email);
  await page.getByLabel(/^Contraseña/).fill(PASSWORD);
  await submit.click();
  await expect(page.getByRole("alert").filter({ hasText: "Ese correo ya está registrado en esta plaza." })).toBeVisible();

  // La plaza elegida se conserva al pasar al acceso.
  await page.getByRole("link", { name: "Entra a tu cuenta" }).click();
  await expect(page).toHaveURL(new RegExp(`/miembro\\?plaza=${OTHER_PLAZA}$`));
  await expect(page.getByLabel("Plaza")).toHaveValue(OTHER_PLAZA);

  await page.evaluate(() => localStorage.clear());
  await login(page, "miembro", email, OTHER_PLAZA);
});
