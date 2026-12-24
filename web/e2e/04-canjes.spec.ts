import { expect, test, type Page } from "@playwright/test";
import { login } from "./helpers";

// Ningún canje se aplica dos veces: ni desde dos pestañas del socio ni con un código ya leído.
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

  test("el local lee el código de un cupón y vale una sola vez", async ({ page, browser }) => {
    await login(page, "miembro");
    await page.goto("/miembro/dashboard/billetera");
    const coupon = page.getByTestId("wallet-coupon").filter({ hasText: "Sesión de spa con 20% de descuento" });
    await coupon.getByRole("button", { name: "Usar cupón" }).click();
    const dialog = page.getByRole("dialog", { name: "Sesión de spa con 20% de descuento" });
    const code = (await dialog.getByTestId("coupon-code").textContent())!;
    expect(code).toMatch(/^[A-Z0-9]{6}$/);
    await expect(dialog.getByText(/Vence en (10|9):\d{2}/)).toBeVisible();

    // Cerrar y abrir de nuevo no gasta el cupón ni cambia el código vigente.
    await dialog.getByRole("button", { name: "Cerrar" }).click();
    await coupon.getByRole("button", { name: "Usar cupón" }).click();
    await expect(dialog.getByTestId("coupon-code")).toHaveText(code);

    // La cámara del local ve el QR que está en la pantalla del socio.
    const qr = await dialog.getByRole("img").screenshot();
    const context = await browser.newContext();
    await context.addInitScript((image) => {
      navigator.mediaDevices.getUserMedia = async () => {
        const picture = new Image();
        picture.src = image;
        await picture.decode();
        const canvas = document.createElement("canvas");
        canvas.width = 640;
        canvas.height = 480;
        const draw = () => {
          const view = canvas.getContext("2d")!;
          view.fillStyle = "white";
          view.fillRect(0, 0, 640, 480);
          view.drawImage(picture, 200, 120, 240, 240);
        };
        draw();
        setInterval(draw, 100);
        return canvas.captureStream(10);
      };
    }, `data:image/png;base64,${qr.toString("base64")}`);
    const store = await context.newPage();
    await login(store, "comercio");
    await store.getByRole("link", { name: "Validar cupón" }).first().click();
    await store.getByRole("button", { name: "Escanear con la cámara" }).click();
    await expect(store.getByRole("heading", { name: "Cupón válido" })).toBeFocused();
    await expect(store.getByText("Sesión de spa con 20% de descuento")).toBeVisible();
    await store.getByRole("button", { name: "Usar cupón" }).click();
    await expect(store.getByRole("heading", { name: "Cupón usado" })).toBeVisible();

    // El socio lo ve sin tocar nada.
    await expect(dialog.getByRole("status")).toContainText("Cupón usado en");
    await dialog.getByRole("button", { name: "Listo" }).click();
    await expect(coupon).toHaveCount(0);

    // El mismo código ya no sirve; se escribe en minúsculas y con espacio.
    await store.getByRole("button", { name: "Validar otro cupón" }).click();
    await store.getByLabel("Código del cupón").fill(`${code.slice(0, 3)} ${code.slice(3)}`.toLowerCase());
    await store.getByRole("button", { name: "Revisar cupón" }).click();
    await expect(store.getByRole("alert").filter({ hasText: "ya se usó" })).toBeVisible();

    // Un cupón de otro local no se puede usar en este.
    await page.getByTestId("wallet-coupon").filter({ hasText: "10% en tu siguiente compra" }).getByRole("button", { name: "Usar cupón" }).click();
    await store.getByLabel("Código del cupón").fill((await page.getByTestId("coupon-code").textContent())!);
    await store.getByRole("button", { name: "Revisar cupón" }).click();
    await expect(store.getByRole("alert").filter({ hasText: "solo se usa en Calzado Andante" })).toBeVisible();
    await context.close();
  });

  test("si la respuesta se pierde, el local sabe que el cupón quedó usado", async ({ page, browser }) => {
    await login(page, "miembro");
    await page.goto("/miembro/dashboard/billetera");
    await page.getByTestId("wallet-coupon").filter({ hasText: "Bebida de cortesía" }).getByRole("button", { name: "Usar cupón" }).click();
    const code = (await page.getByTestId("coupon-code").textContent())!;

    const context = await browser.newContext();
    const store = await context.newPage();
    await login(store, "comercio");
    await store.goto("/comercio/dashboard/cupones");
    await store.getByLabel("Código del cupón").fill(code);
    await store.getByRole("button", { name: "Revisar cupón" }).click();
    // El servidor lo aplica, pero la respuesta no llega.
    await store.route("**/retailer/coupons/redeem", async (route) => { await route.fetch(); await route.abort(); }, { times: 1 });
    await store.getByRole("button", { name: "Usar cupón" }).click();
    await expect(store.getByRole("alert").filter({ hasText: "No pudimos confirmar" })).toBeVisible();
    await store.getByRole("button", { name: "Reintentar" }).click();
    await expect(store.getByRole("alert").filter({ hasText: "es el que acabas de confirmar" })).toBeVisible();
    await context.close();
  });
});
