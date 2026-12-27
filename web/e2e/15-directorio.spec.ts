import { expect, test } from "@playwright/test";
import { login } from "./helpers";

// PNG de 1 × 1: la API revisa el contenido, no solo la extensión.
const LOGO = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");

test("el locatario guarda su marca y el socio la ve en el directorio", async ({ page, browser }) => {
  await login(page, "comercio");
  await page.getByRole("link", { name: "Perfil de marca" }).first().click();
  await page.locator('input[type="file"]').setInputFiles({ name: "logo.png", mimeType: "image/png", buffer: LOGO });
  await expect(page.getByRole("group", { name: "Logotipo" }).locator("img")).toBeVisible();
  await page.getByLabel("Lema").fill("Calma para todos los días");
  await page.getByLabel(/Servicios destacados/).fill("Envío a domicilio, Pago con tarjeta");
  await page.getByRole("button", { name: "Guardar cambios" }).click();
  await expect(page.getByText("Perfil actualizado.")).toBeVisible();

  const member = await browser.newContext();
  const socio = await member.newPage();
  await login(socio, "miembro");
  await socio.getByRole("link", { name: /Directorio/ }).first().click();
  const local = socio.getByRole("article").filter({ hasText: "Raíz Bienestar" });
  await expect(local.getByText("Calma para todos los días")).toBeVisible();
  await expect(local.getByRole("listitem")).toHaveText(["Envío a domicilio", "Pago con tarjeta"]);
  await expect.poll(() => local.locator("img").evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);

  // Un logotipo que ya no se puede leer deja la inicial, no una imagen rota.
  await socio.route("**/uploads/**", (route) => route.abort());
  await socio.reload();
  await expect(local.getByText("R", { exact: true })).toBeVisible();
  await expect(local.locator("img")).toHaveCount(0);
  await member.close();
});
