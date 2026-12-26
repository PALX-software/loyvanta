import { expect, test } from "@playwright/test";
import { login, OTHER_PLAZA, NOTICE, PASSWORD } from "./helpers";

test("un socio cambia su contraseña y sigue con la sesión abierta", async ({ page, request }) => {
  const email = "clave.e2e@demo.com";
  const api = process.env.E2E_API_URL ?? "http://127.0.0.1:4100";
  await request.post(`${api}/auth/register`, { data: { plazaSlug: OTHER_PLAZA, name: "Clara Clave", email, password: PASSWORD, ...NOTICE } });
  await login(page, "miembro", email, OTHER_PLAZA);
  await page.getByRole("link", { name: "Perfil" }).first().click();

  const section = page.getByRole("region", { name: "Contraseña" });
  await section.getByRole("button", { name: "Cambiar contraseña" }).click();
  const current = section.getByLabel("Contraseña actual");
  await current.fill("incorrecta");
  await section.getByLabel("Contraseña nueva (mínimo 8 caracteres)").fill("clave-nueva-9");
  await section.getByLabel("Confirma la contraseña nueva").fill("clave-nueva-8");
  await section.getByRole("button", { name: "Guardar contraseña" }).click();
  await expect(section.getByRole("alert")).toHaveText("Las contraseñas nuevas no coinciden.");
  await section.getByLabel("Confirma la contraseña nueva").fill("clave-nueva-9");
  await section.getByRole("button", { name: "Guardar contraseña" }).click();
  await expect(section.getByRole("alert")).toHaveText("La contraseña actual no es correcta.");
  await current.fill(PASSWORD);
  await section.getByRole("button", { name: "Guardar contraseña" }).click();
  await expect(section.getByRole("status")).toHaveText("Cambiaste tu contraseña.");

  // La sesión de esta pestaña sigue; la contraseña anterior ya no sirve.
  await page.reload();
  await expect(page.getByRole("button", { name: "Cambiar contraseña" })).toBeVisible();
  const attempt = (password: string) => request.post(`${api}/auth/login`, { data: { plazaSlug: OTHER_PLAZA, email, password } });
  expect((await attempt(PASSWORD)).status()).toBe(401);
  expect((await attempt("clave-nueva-9")).status()).toBe(200);
});
