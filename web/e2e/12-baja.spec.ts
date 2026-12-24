import { expect, test } from "@playwright/test";
import { login, NOTICE, OTHER_PLAZA, PASSWORD } from "./helpers";

test("un socio elimina su cuenta desde su perfil", async ({ page, request }) => {
  const email = "baja.e2e@demo.com";
  const api = process.env.E2E_API_URL ?? "http://127.0.0.1:4100";
  await request.post(`${api}/auth/register`, { data: { plazaSlug: OTHER_PLAZA, name: "Bruno Baja", email, password: PASSWORD, ...NOTICE } });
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

test("Escape no oculta una baja en curso y, si no se confirma, se puede reintentar", async ({ page }) => {
  await login(page, "miembro");
  await page.goto("/miembro/dashboard/perfil");
  let attempts = 0;
  let release = () => {};
  const held = new Promise<void>((resolve) => { release = resolve; });
  await page.route(/\/member\/account$/, async (route) => {
    if (route.request().method() !== "DELETE") return route.fallback();
    if (++attempts > 1) return route.fulfill({ status: 401, headers: { "access-control-allow-origin": "*" }, json: { error: "Sesión no válida" } });
    await held;
    await route.abort();
  });
  await page.getByRole("button", { name: "Eliminar mi cuenta" }).click();
  const dialog = page.getByRole("dialog", { name: "¿Eliminar tu cuenta?" });
  const password = dialog.getByLabel("Escribe tu contraseña para confirmar");
  await password.fill("cualquiera");
  await dialog.getByRole("button", { name: "Sí, eliminar" }).click();
  await expect(dialog.getByRole("button", { name: "Eliminando…" })).toBeVisible();
  for (let i = 0; i < 3; i++) await page.keyboard.press("Escape");
  await expect(dialog).toBeVisible();
  release();
  await expect(dialog.getByRole("alert")).toContainText("No pudimos confirmar si tu cuenta se eliminó");
  await expect(password).toBeFocused();
  // El primer intento sí se aplicó: al repetirlo la sesión ya no existe y el acceso pide verificar.
  await dialog.getByRole("button", { name: "Conservar mi cuenta" }).click();
  await page.getByRole("button", { name: "Eliminar mi cuenta" }).click();
  await password.fill("cualquiera");
  await password.press("Enter");
  await expect(page).toHaveURL(/\/miembro\/?\?verificar=1$/);
});

test("la página pública explica cómo eliminar la cuenta", async ({ page }) => {
  await page.goto("/eliminar-cuenta");
  await expect(page.getByRole("heading", { level: 1, name: "Eliminar tu cuenta de socio" })).toBeVisible();
  await page.getByRole("link", { name: "Entrar a mi cuenta" }).click();
  await expect(page).toHaveURL(/\/miembro$/);
});
