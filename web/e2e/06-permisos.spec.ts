import { expect, test } from "@playwright/test";
import { E2E_API_URL } from "./env";
import { login, loginHeadings } from "./helpers";

test.describe("Un miembro no puede abrir los portales de admin ni de comercio", () => {
  test.beforeEach(async ({ page }) => {
    await login(page, "miembro");
  });

  for (const path of ["/admin/dashboard", "/admin/dashboard/asistente/metricas", "/admin/dashboard/locatarios", "/admin/plaza"]) {
    test(`redirige ${path} al inicio de sesión de admin`, async ({ page }) => {
      await page.goto(path);
      await expect(page).toHaveURL(/\/admin$/);
      await expect(page.getByRole("heading", { name: loginHeadings.admin })).toBeVisible();
    });
  }

  for (const path of ["/comercio/dashboard", "/comercio/dashboard/compras"]) {
    test(`redirige ${path} al inicio de sesión de comercio`, async ({ page }) => {
      await page.goto(path);
      await expect(page).toHaveURL(/\/comercio$/);
      await expect(page.getByRole("heading", { name: loginHeadings.comercio })).toBeVisible();
    });
  }

  test("la API rechaza el token de miembro en rutas de admin y comercio", async ({ page, request }) => {
    const token = await page.evaluate(() => localStorage.getItem("loyvanta_member_token"));
    expect(token).toBeTruthy();
    const headers = { Authorization: `Bearer ${token}` };
    for (const path of ["/admin/metrics", "/admin/assistant/metrics", "/retailer/me"]) {
      const res = await request.get(`${E2E_API_URL}${path}`, { headers });
      expect(res.status(), path).toBe(403);
    }
    const award = await request.post(`${E2E_API_URL}/retailer/points/award`, {
      headers,
      data: { memberCode: "EV-8829-XD1", amountSpent: 100 },
    });
    expect(award.status()).toBe(403);
  });
});
