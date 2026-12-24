import { expect, test } from "@playwright/test";
import { login, OTHER_PLAZA } from "./helpers";

// En Plaza Mirador, para no mover los saldos ni el catálogo que usan las demás pruebas.
const ADMIN = "admin.mirador@demo.com";

test("la plaza publica una recompensa, el socio la ve y la plaza la retira", async ({ page, browser }) => {
  await login(page, "admin", ADMIN);
  await page.getByRole("link", { name: "Recompensas" }).click();
  await page.getByRole("button", { name: "Nueva recompensa" }).click();
  await page.getByLabel("Título").fill("Taza de colección");
  await page.getByLabel("Dónde se usa").selectOption({ label: "Librería Cardinal" });
  await page.getByLabel("Descripción").fill("Una taza por socio");
  await page.getByLabel("Qué recibe el socio").fill("1 taza");
  await page.getByLabel("Costo en puntos").fill("50");
  await page.getByLabel("Vigencia hasta").fill("2031-05-20");
  await page.getByRole("button", { name: "Publicar recompensa" }).click();
  const item = page.getByRole("listitem").filter({ hasText: "Taza de colección" });
  await expect(item).toContainText("En el catálogo");
  await expect(item).toContainText("20 may 2031");
  await expect(page.getByRole("button", { name: "Nueva recompensa" })).toBeFocused();

  const member = await (await browser.newContext()).newPage();
  await login(member, "miembro", "lucia@demo.com", OTHER_PLAZA);
  await member.getByRole("link", { name: "Campañas" }).click();
  await expect(member.getByText("Taza de colección").first()).toBeVisible();

  await expect(member.getByText("1 taza").first()).toBeVisible();

  const withdraw = item.getByRole("button", { name: "Retirar Taza de colección" });
  await withdraw.click();
  await item.getByRole("button", { name: "Conservar" }).click();
  await expect(withdraw).toBeFocused();
  await withdraw.click();
  await item.getByRole("button", { name: "Sí, retirar" }).click();
  await expect(item).toContainText("Fuera del catálogo");
  await expect(page.locator("#aviso-recompensas")).toBeFocused();
  await member.reload();
  await expect(member.getByRole("heading", { level: 1 })).toBeVisible();
  await member.waitForLoadState("networkidle");
  await expect(member.getByText("Taza de colección")).toHaveCount(0);
  await member.context().close();
});

test("la plaza cambia la ubicación de un local", async ({ page }) => {
  await login(page, "admin", ADMIN);
  await page.getByRole("link", { name: "Locatarios" }).first().click();
  await page.getByRole("button", { name: "Cambiar ubicación de Óptica Clara" }).click();
  const coordinates = page.getByLabel("Coordenadas para el check-in");
  await coordinates.fill("L9");
  await page.getByRole("button", { name: "Guardar ubicación" }).click();
  await expect(page.getByRole("form", { name: "Ubicación de Óptica Clara" }).getByRole("alert")).toContainText("Escribe las coordenadas");
  await coordinates.fill("19.0414, -98.2063");
  await page.getByRole("button", { name: "Guardar ubicación" }).click();
  await expect(coordinates).toHaveCount(0);
  const change = page.getByRole("button", { name: "Cambiar ubicación de Óptica Clara" });
  await expect(change).toBeFocused();
  await change.click();
  await expect(coordinates).toHaveValue("19.041400, -98.206300");
});

test("una lectura de ubicación tardía no cambia las coordenadas de otro local", async ({ page }) => {
  // El navegador entrega la posición solo cuando la prueba lo pide.
  await page.addInitScript(() => {
    navigator.geolocation.getCurrentPosition = (done) => {
      (window as unknown as { answer: () => void }).answer = () =>
        done({ coords: { latitude: 1, longitude: 2, accuracy: 5 } } as GeolocationPosition);
    };
  });
  await login(page, "admin", ADMIN);
  await page.getByRole("link", { name: "Locatarios" }).first().click();
  await page.getByRole("button", { name: "Cambiar ubicación de Óptica Clara" }).click();
  await page.getByRole("button", { name: "Usar mi ubicación actual" }).click();
  await page.getByRole("button", { name: "Cancelar" }).click();
  await page.getByRole("button", { name: "Cambiar ubicación de Librería Cardinal" }).click();
  const coordinates = page.getByLabel("Coordenadas para el check-in");
  const before = await coordinates.inputValue();
  await page.evaluate(() => (window as unknown as { answer: () => void }).answer());
  await page.waitForTimeout(200);
  await expect(coordinates).toHaveValue(before);
});
