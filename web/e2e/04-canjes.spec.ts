import { expect, test, type Page } from "@playwright/test";
import { login } from "./helpers";

// Cada canje se intenta desde dos pestañas con la misma sesión: la primera
// confirmación se aplica y la segunda debe rechazarse.
test.describe("Canjes del miembro", () => {
  test("obtiene una recompensa una sola vez", async ({ page, context }) => {
    await login(page, "miembro");
    const second = await context.newPage();
    await second.goto("/miembro/dashboard");

    const open = async (p: Page) => {
      await p.getByRole("button", { name: "Obtener por 500 pts" }).click();
      const dialog = p.getByRole("dialog", { name: "Bebida de cortesía" });
      await expect(dialog).toBeVisible();
      return dialog;
    };
    const first = await open(page);
    const other = await open(second);

    await first.getByRole("button", { name: "Confirmar por 500 pts" }).click();
    await expect(first.getByRole("status")).toContainText("Guardamos el cupón en tu billetera");
    await expect(first.getByRole("status")).toContainText("11,950 pts");
    await first.getByRole("button", { name: "Listo" }).click();
    await expect(page.getByRole("button", { name: "Obtener por 500 pts" })).toHaveCount(0);
    await expect(page.getByRole("listitem").filter({ hasText: "Canje: Bebida de cortesía" })).toBeVisible();

    await other.getByRole("button", { name: "Confirmar por 500 pts" }).click();
    await expect(other.getByRole("alert")).toContainText("cambiaron");

    // Solo se descontó una vez y el cupón quedó en la billetera.
    await page.goto("/miembro/dashboard/billetera");
    await expect(page.getByText(/11,950\s*pts/)).toBeVisible();
    await expect(page.getByTestId("wallet-coupon").filter({ hasText: "Bebida de cortesía" })).toHaveCount(1);
  });

  test("usa un cupón una sola vez", async ({ page, context }) => {
    await login(page, "miembro");
    await page.goto("/miembro/dashboard/billetera");
    const second = await context.newPage();
    await second.goto("/miembro/dashboard/billetera");

    const open = async (p: Page) => {
      await p.getByTestId("wallet-coupon").filter({ hasText: "10% en tu siguiente compra" })
        .getByRole("button", { name: "Usar cupón" }).click();
      const dialog = p.getByRole("dialog", { name: "10% en tu siguiente compra" });
      await expect(dialog).toBeVisible();
      return dialog;
    };
    const first = await open(page);
    const other = await open(second);

    await first.getByRole("button", { name: "Confirmar uso" }).click();
    await expect(first.getByRole("status")).toContainText("Cupón utilizado el");
    await first.getByRole("button", { name: "Listo" }).click();
    await expect(page.getByTestId("wallet-coupon").filter({ hasText: "10% en tu siguiente compra" })).toHaveCount(0);

    await other.getByRole("button", { name: "Confirmar uso" }).click();
    await expect(other.getByRole("alert")).toContainText("Este cupón ya no está disponible");
  });

  test("obtiene la promoción de un locatario y la recibe como cupón", async ({ page }) => {
    await login(page, "miembro");
    await page.goto("/miembro/dashboard/campanas");
    await page.getByRole("button", { name: "Obtener por 1,500 pts" }).click();
    const dialog = page.getByRole("dialog", { name: "Sesión de spa con 20% de descuento" });
    await expect(dialog).toContainText("Raíz Bienestar");
    await dialog.getByRole("button", { name: "Confirmar por 1,500 pts" }).click();
    await expect(dialog.getByRole("status")).toContainText("Guardamos el cupón en tu billetera");
    await dialog.getByRole("button", { name: "Listo" }).click();

    await expect(page.getByRole("button", { name: "Obtener por 1,500 pts" })).toHaveCount(0);
    const coupon = page.getByTestId("wallet-coupon").filter({ hasText: "Sesión de spa con 20% de descuento" });
    await expect(coupon).toContainText("Raíz Bienestar");
    await expect(coupon.getByRole("button", { name: "Usar cupón" })).toBeVisible();
  });
});
