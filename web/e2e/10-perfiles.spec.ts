import { expect, test } from "@playwright/test";
import { loginHeadings } from "./helpers";

test.describe("Socio, locatario o plaza", () => {
  for (const [name, path, heading] of [
    ["socio", "/miembro", loginHeadings.miembro],
    ["locatario", "/comercio", loginHeadings.comercio],
    ["plaza", "/admin", loginHeadings.admin],
  ] as const) {
    test(`la página pública lleva al acceso de ${name}`, async ({ page }) => {
      await page.goto("/");
      await page.getByRole("link", { name: "Entrar", exact: true }).click();
      await page.getByRole("link", { name: `Entrar como ${name}` }).click();
      await expect(page).toHaveURL(new RegExp(`${path}$`));
      await expect(page.getByRole("heading", { name: heading })).toBeVisible();
    });
  }

  test("el acceso de plaza dice para quién es", async ({ page }) => {
    await page.goto("/admin");
    await expect(page.getByRole("heading", { name: "Este acceso es para plazas" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Entrar como socio" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Entrar como locatario" })).toBeVisible();
  });

  test("cada acceso dice para quién es y ofrece los otros dos", async ({ page }) => {
    await page.goto("/miembro");
    await expect(page.getByRole("heading", { name: "Este acceso es para socios" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Entrar como socio" })).toHaveCount(0);
    await expect(page.getByRole("link", { name: "Entrar como plaza" })).toBeVisible();
    await page.getByRole("link", { name: "Entrar como locatario" }).click();
    await expect(page).toHaveURL(/\/comercio$/);
    await expect(page.getByRole("heading", { name: "Este acceso es para locatarios" })).toBeVisible();
  });
});
