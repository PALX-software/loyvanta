import { expect, test } from "@playwright/test";
import { login, OTHER_PLAZA } from "./helpers";

// En Plaza Mirador, para no mover los saldos ni el catálogo que usan las demás pruebas.
const ADMIN = "admin.mirador@demo.com";
const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Mexico_City" }).format(new Date());

test("la plaza invita, el locatario se suma con una promoción y el socio las ve juntas", async ({ page, browser }) => {
  await login(page, "admin", ADMIN);
  await page.getByRole("link", { name: "Campañas" }).click();
  await page.getByRole("link", { name: "Nueva campaña" }).click();
  await page.getByLabel("Nombre").fill("Noche de lectura");
  await page.getByLabel("Descripción para los socios").fill("Una noche entre libros y café.");
  await page.getByLabel("Empieza").fill(today());
  await page.getByLabel("Termina").fill("2031-05-20");
  await page.getByLabel("Qué pides a los locatarios").fill("Un detalle para lectores.");
  await page.getByLabel("Responder a más tardar el").fill(today());
  await page.getByText("Elegir locales").click();
  await page.getByRole("checkbox", { name: /Librería Cardinal/ }).check();
  await page.getByRole("button", { name: "Invitar a 1 local" }).click();
  await expect(page.getByRole("heading", { name: "Noche de lectura" })).toBeVisible();
  await expect(page.getByText("Aún no se suma ningún local.")).toBeVisible();
  await page.getByRole("button", { name: "Recordar a 1 local" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Recordatorio enviado a 1 local" })).toBeVisible();

  const shop = await (await browser.newContext()).newPage();
  await login(shop, "comercio", "comercio.mirador@demo.com");
  await shop.getByRole("link", { name: "Campañas" }).click();
  await expect(shop.getByRole("heading", { name: "Tu plaza espera tu respuesta para «Noche de lectura»" })).toBeVisible();
  await shop.getByRole("link", { name: "Ver invitación a Noche de lectura" }).click();
  await expect(shop.getByText("Un detalle para lectores.")).toBeVisible();
  await shop.getByText("Crear una promoción nueva").click();
  await shop.getByRole("link", { name: "Crear promoción" }).click();
  await expect(shop.getByLabel("Termina")).toHaveValue("2031-05-20");
  await shop.getByLabel("Título").fill("Café para leer");
  await shop.getByLabel("Qué recibe el socio").fill("1 café");
  await shop.getByLabel("Descripción").fill("Con cualquier libro.");
  await shop.getByLabel("Costo en puntos").fill("70");
  await shop.getByLabel("Límite de cupones (opcional)").fill("10");
  await shop.getByRole("button", { name: "Publicar y participar" }).click();
  await expect(shop.getByText("Participas con «Café para leer».")).toBeVisible();

  const member = await (await browser.newContext()).newPage();
  await login(member, "miembro", "lucia@demo.com", OTHER_PLAZA);
  await member.getByRole("link", { name: "Campañas" }).click();
  const group = member.getByRole("region", { name: "Noche de lectura" });
  await expect(group).toContainText("Una noche entre libros y café.");
  await group.getByRole("button", { name: "Obtener por 70 pts" }).click();
  await member.getByRole("button", { name: "Confirmar por 70 pts" }).click();
  await expect(member.getByRole("dialog").getByRole("status")).toContainText("Guardamos el cupón");

  await page.reload();
  const row = page.getByRole("row").filter({ hasText: "Librería Cardinal" });
  await expect(row).toContainText("Café para leer");
  await expect(row.getByRole("cell").nth(1)).toHaveText("1");

  // Con un cupón entregado ya no se edita; se puede subir el límite.
  await shop.getByRole("link", { name: "Ver resultados" }).click();
  await expect(shop.getByText("de 10 cupones")).toBeVisible();
  await expect(shop.getByRole("link", { name: "Editar" })).toHaveCount(0);
  await shop.getByRole("button", { name: "Subir límite" }).click();
  await shop.getByLabel("Nuevo límite, mayor que 10").fill("20");
  await shop.getByRole("button", { name: "Guardar límite" }).click();
  await expect(shop.getByText("de 20 cupones", { exact: true })).toBeVisible();
  await expect(shop.getByRole("status").filter({ hasText: "El límite ahora es de 20 cupones." })).toBeVisible();

  // Terminar la campaña no termina la promoción del local.
  await page.getByRole("button", { name: "Terminar campaña" }).click();
  await page.getByRole("button", { name: "Sí, terminar" }).click();
  await expect(page.getByRole("status").filter({ hasText: "La campaña terminó." })).toBeVisible();
  await member.reload();
  await expect(member.getByRole("heading", { level: 1 })).toBeVisible();
  await expect(member.getByText("Noche de lectura")).toHaveCount(0);
  await shop.context().close();
  await member.context().close();
});

test("la plaza guarda un borrador y lo elimina", async ({ page }) => {
  await login(page, "admin", ADMIN);
  await page.goto("/admin/dashboard/campanas/nueva");
  await page.getByLabel("Nombre").fill("Borrador E2E");
  await page.getByLabel("Descripción para los socios").fill("Por definir.");
  await page.getByLabel("Empieza").fill("2031-05-01");
  await page.getByLabel("Termina").fill("2031-05-20");
  await page.getByLabel("Qué pides a los locatarios").fill("Por definir.");
  await page.getByLabel("Responder a más tardar el").fill("2031-04-20");
  await page.getByRole("button", { name: "Guardar borrador" }).click();
  await page.getByRole("link", { name: "Continuar Borrador E2E" }).click();
  await expect(page.getByLabel("Nombre")).toHaveValue("Borrador E2E");
  await page.getByRole("button", { name: "Eliminar borrador" }).click();
  await page.getByRole("button", { name: "Sí, eliminar" }).click();
  await expect(page.getByRole("link", { name: "Nueva campaña" })).toBeVisible();
  await page.waitForLoadState("networkidle");
  await expect(page.getByText("Borrador E2E")).toHaveCount(0);
});

test("la plaza da acceso a un locatario y él entra al portal de su local", async ({ page, browser }) => {
  await login(page, "admin", ADMIN);
  await page.getByRole("link", { name: "Locatarios" }).first().click();
  await page.getByRole("button", { name: "Dar acceso a Óptica Clara" }).click();
  await page.getByLabel("Nombre del locatario").fill("Óptica Clara");
  await page.getByLabel("Correo con el que entrará").fill("optica.e2e@demo.com");
  await page.getByRole("button", { name: "Crear acceso" }).click();
  const password = (await page.getByTestId("retailer-temporary-password").textContent())!;

  const shop = await (await browser.newContext()).newPage();
  await shop.goto("/comercio");
  await shop.getByLabel("Correo").fill("optica.e2e@demo.com");
  await shop.getByLabel("Contraseña").fill(password);
  await shop.getByRole("button", { name: "Ingresar" }).click();
  await expect(shop).toHaveURL(/\/comercio\/contrasena/);
  await shop.context().close();

  // Filtrar la lista no pierde la contraseña, que solo se muestra una vez.
  await page.getByRole("button", { name: /^Libros/ }).click();
  await expect(page.getByTestId("retailer-temporary-password")).toHaveText(password);
  await page.getByRole("button", { name: /^Todos/ }).click();
  await page.getByRole("button", { name: "Ya las entregué" }).click();
  await expect(page.getByText("Entra al portal con optica.e2e@demo.com")).toBeVisible();
});
