import { expect, test, type Page } from "@playwright/test";
import { E2E_API_URL } from "./env";
import { PASSWORD, SUPERADMIN, superadminCode } from "./helpers";

// Recorrido completo de una plaza nueva: plataforma, plaza, locatario y socio, hasta usar un cupón.
const HERE = { latitude: 20.967, longitude: -89.6237 };

async function firstLogin(page: Page, path: "/admin" | "/comercio", email: string, temporary: string) {
  await page.goto(path);
  await page.getByLabel("Correo").fill(email);
  await page.getByLabel("Contraseña").fill(temporary);
  await page.getByRole("button", { name: "Ingresar" }).click();
  await expect(page).toHaveURL(new RegExp(`${path}/contrasena$`));
  await page.getByLabel("Contraseña temporal").fill(temporary);
  await page.getByLabel(/^Contraseña nueva/).fill("definitiva-2026");
  await page.getByLabel("Confirma la contraseña nueva").fill("definitiva-2026");
  await page.getByRole("button", { name: "Guardar contraseña" }).click();
  await expect(page).toHaveURL(new RegExp(`${path}/dashboard$`));
}

test("de la plaza nueva al cupón usado en caja", async ({ browser, request }) => {
  test.setTimeout(90_000);
  const open = async () => (await browser.newContext()).newPage();
  const [platform, admin, retailer, member] = [await open(), await open(), await open(), await open()];

  await test.step("la plataforma crea la plaza, su administración y la activa", async () => {
    await platform.goto("/superadmin");
    await platform.getByLabel("Correo").fill(SUPERADMIN.email);
    await platform.getByLabel("Contraseña").fill(SUPERADMIN.password);
    await platform.getByRole("button", { name: "Ingresar" }).click();
    // Un código solo sirve una vez: si otra prueba usó el de este medio minuto, se espera al siguiente.
    await expect(async () => {
      await platform.getByLabel(/Código de 6 dígitos/).fill(superadminCode());
      await platform.getByRole("button", { name: "Ingresar" }).click();
      await expect(platform).toHaveURL(/\/superadmin\/plazas$/, { timeout: 3_000 });
    }).toPass({ timeout: 40_000, intervals: [5_000] });
    platform.on("dialog", (dialog) => dialog.accept());
    await platform.getByRole("button", { name: "Nueva plaza" }).click();
    await platform.getByLabel("Nombre de la plaza").fill("Plaza Recorrido");
    await platform.getByLabel("Ciudad").fill("Mérida");
    await platform.getByRole("button", { name: "Crear plaza" }).click();
    await platform.getByRole("link", { name: /Plaza Recorrido/ }).click();
    await platform.getByLabel("Nombre de quien administra").fill("Gerencia Recorrido");
    await platform.getByLabel("Correo de quien administra").fill("gerencia.recorrido@demo.com");
    await platform.getByRole("button", { name: "Crear cuenta de administración" }).click();
    const temporary = (await platform.getByTestId("temporary-password").first().textContent())!.trim();
    const activate = platform.getByRole("button", { name: "Activar plaza" });
    if (await activate.isVisible()) await activate.click();
    await expect(platform.getByRole("button", { name: "Suspender plaza" })).toBeVisible();
    await firstLogin(admin, "/admin", "gerencia.recorrido@demo.com", temporary);
  });

  await test.step("la plaza registra un locatario con su ubicación y publica una recompensa", async () => {
    await admin.getByRole("link", { name: "Locatarios" }).first().click();
    await admin.getByRole("link", { name: "Registrar locatario" }).click();
    await admin.getByLabel("Nombre comercial").fill("Café Recorrido");
    await admin.getByLabel("Categoría").selectOption("Comida");
    await admin.getByLabel("Local", { exact: true }).fill("L1");
    await admin.getByLabel("Coordenadas para el check-in").fill(`${HERE.latitude}, ${HERE.longitude}`);
    await admin.getByLabel("Nombre del representante").fill("Responsable Recorrido");
    await admin.getByLabel("Correo profesional").fill("cafe.recorrido@demo.com");
    await admin.getByRole("button", { name: "Registrar locatario" }).click();
    const temporary = (await admin.getByTestId("retailer-temporary-password").textContent())!.trim();
    await firstLogin(retailer, "/comercio", "cafe.recorrido@demo.com", temporary);

    await admin.getByRole("link", { name: "Recompensas" }).click();
    await expect(admin.getByText("Tu catálogo está vacío.")).toBeVisible();
    await admin.getByRole("button", { name: "Nueva recompensa" }).click();
    await admin.getByLabel("Título").fill("Café de bienvenida");
    await admin.getByLabel("Descripción").fill("Un café americano");
    await admin.getByLabel("Dónde se usa").selectOption({ label: "Café Recorrido" });
    await admin.getByLabel("Qué recibe el socio").fill("1 café");
    await admin.getByLabel("Costo en puntos").fill("150");
    await admin.getByLabel("Vigencia hasta").fill("2031-05-20");
    await admin.getByRole("button", { name: "Publicar recompensa" }).click();
    await expect(admin.getByRole("listitem").filter({ hasText: "Café de bienvenida" })).toContainText("En el catálogo");
  });

  const email = "socia.recorrido@demo.com";
  let code = "";
  await test.step("la socia se registra, hace check-in y ve su código", async () => {
    // El registro y el check-in son de la app móvil: aquí se usan las mismas peticiones.
    const registered = await request.post(`${E2E_API_URL}/auth/register`, {
      data: { plazaSlug: "plaza-recorrido", name: "Renata Recorrido", email, password: PASSWORD },
    });
    expect(registered.status()).toBe(201);
    const headers = { Authorization: `Bearer ${(await registered.json()).token}` };
    const checkin = await (await request.post(`${E2E_API_URL}/points/checkin`, { headers, data: HERE })).json();
    expect(checkin).toMatchObject({ checkedIn: true, store: { name: "Café Recorrido" } });

    await member.goto("/miembro?plaza=plaza-recorrido");
    await expect(member.getByLabel("Plaza")).toHaveValue("plaza-recorrido");
    await member.getByLabel("Correo").fill(email);
    await member.getByLabel("Contraseña").fill(PASSWORD);
    await member.getByRole("button", { name: "Ingresar" }).click();
    await expect(member.getByRole("heading", { name: "Hola, Renata" })).toBeVisible();
    await member.getByRole("link", { name: "Perfil" }).first().click();
    code = (await member.getByText(/^EV-\d{4}-[A-Z0-9]{3}$/).first().textContent())!.trim();
  });

  await test.step("el locatario registra su compra", async () => {
    await retailer.getByRole("link", { name: "Registrar compra" }).first().click();
    await retailer.getByPlaceholder("EV-1234-ABC").fill(code);
    await retailer.getByPlaceholder("150.00").fill("200");
    await retailer.getByPlaceholder("Ej. CAJA1-005127").fill("RECORRIDO-1");
    await retailer.locator("form").getByRole("button").last().click();
    await retailer.getByRole("button", { name: /^Confirmar/ }).click();
    await expect(retailer.getByText("Renata Recorrido").first()).toBeVisible();
  });

  await test.step("la socia obtiene la recompensa y el local lee su cupón", async () => {
    await member.goto("/miembro/dashboard/campanas");
    await member.getByRole("button", { name: "Obtener por 150 pts" }).click();
    const dialog = member.getByRole("dialog").filter({ hasText: "Café de bienvenida" });
    await expect(dialog).toContainText("1 café");
    await dialog.getByRole("button", { name: "Confirmar por 150 pts" }).click();
    await expect(dialog.getByRole("status")).toContainText("Guardamos el cupón en tu billetera.");
    await dialog.getByRole("button", { name: "Listo" }).click();
    await member.getByRole("link", { name: "Billetera" }).first().click();
    const coupon = member.getByTestId("wallet-coupon").filter({ hasText: "Café de bienvenida" });
    await coupon.getByRole("button", { name: "Usar cupón" }).click();
    const code = (await member.getByTestId("coupon-code").textContent())!;
    await retailer.getByRole("link", { name: "Validar cupón" }).first().click();
    await retailer.getByLabel("Código del cupón").fill(code);
    await retailer.getByRole("button", { name: "Revisar cupón" }).click();
    await expect(retailer.getByText("Café de bienvenida")).toBeVisible();
    await retailer.getByRole("button", { name: "Usar cupón" }).click();
    await expect(retailer.getByRole("heading", { name: "Cupón usado" })).toBeVisible();
    await expect(member.getByText("Cupón usado en Café Recorrido.")).toBeVisible();
  });

  await test.step("la plaza ve el resultado, sin datos personales", async () => {
    await admin.reload();
    await expect(admin.getByRole("listitem").filter({ hasText: "Café de bienvenida" })).toContainText("Obtenida 1 vez");
    await admin.getByRole("link", { name: "Analíticas" }).click();
    await expect(admin.getByText("Café Recorrido").first()).toBeVisible();
    await expect(admin.getByText(email)).toHaveCount(0);
  });

  for (const page of [platform, admin, retailer, member]) await page.context().close();
});
