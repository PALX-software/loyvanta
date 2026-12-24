import { createHmac } from "node:crypto";
import { expect, test } from "@playwright/test";
import { E2E_API_URL } from "./env";
import { DEMO_PLAZA } from "./helpers";

// Demo superadmin created by server/prisma/seed.ts. The TOTP secret is the demo-only value in
// server/prisma/demoSecrets.ts; production superadmins are created with `npm run superadmin:create`.
const SUPERADMIN = { email: "superadmin@demo.com", password: "demo-superadmin-1234" };
const DEMO_TOTP_SECRET = "JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP";

function base32Decode(input: string) {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  let bits = "";
  for (const char of input.replace(/=+$/, "")) bits += alphabet.indexOf(char).toString(2).padStart(5, "0");
  const bytes = [];
  for (let i = 0; i + 8 <= bits.length; i += 8) bytes.push(parseInt(bits.slice(i, i + 8), 2));
  return Buffer.from(bytes);
}

/** RFC 6238 code (SHA-1, 6 digits, 30 s) for the given time. */
function totp(secret: string, now = Date.now()) {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(now / 30_000)));
  const hmac = createHmac("sha1", base32Decode(secret)).update(counter).digest();
  const offset = hmac[hmac.length - 1] & 0xf;
  const value = (hmac.readUInt32BE(offset) & 0x7fffffff) % 1_000_000;
  return value.toString().padStart(6, "0");
}

test.describe("Portal de la plataforma (superadministración)", () => {
  test("da de alta una plaza con su administración y la suspende", async ({ page, request }) => {
    // Plaza tokens are not accepted by the platform API.
    const member = await request.post(`${E2E_API_URL}/auth/login`, {
      data: { plazaSlug: DEMO_PLAZA, email: "javier@demo.com", password: "demo1234" },
    });
    const memberToken = (await member.json()).token;
    expect((await request.get(`${E2E_API_URL}/superadmin/plazas`, { headers: { Authorization: `Bearer ${memberToken}` } })).status()).toBe(401);

    await page.goto("/superadmin");
    await expect(page.getByRole("heading", { name: "Administración de la plataforma" })).toBeVisible();
    await page.getByLabel("Correo").fill(SUPERADMIN.email);
    await page.getByLabel("Contraseña").fill(SUPERADMIN.password);
    await page.getByRole("button", { name: "Ingresar" }).click();
    // Without a code the API asks for it.
    await expect(page.getByLabel(/Código de 6 dígitos/)).toBeVisible();
    await page.getByLabel(/Código de 6 dígitos/).fill(totp(DEMO_TOTP_SECRET));
    await page.getByRole("button", { name: "Ingresar" }).click();

    await expect(page).toHaveURL(/\/superadmin\/plazas$/);
    await expect(page.getByRole("heading", { name: "Plazas" })).toBeVisible();
    await expect(page.getByText("Plaza Alameda")).toBeVisible();
    await expect(page.getByText("Plaza Mirador")).toBeVisible();
    // Only counts; no member names or e-mails.
    await expect(page.getByText("javier@demo.com")).toHaveCount(0);

    await page.getByRole("button", { name: "Nueva plaza" }).click();
    await page.getByLabel("Nombre de la plaza").fill("Plaza Ribera");
    await expect(page.getByLabel(/Identificador/)).toHaveValue("plaza-ribera");
    await page.getByLabel("Ciudad").fill("Mérida");
    await page.getByRole("button", { name: "Crear plaza" }).click();
    await page.getByRole("link", { name: /Plaza Ribera/ }).click();

    await expect(page.getByRole("heading", { name: "Plaza Ribera" })).toBeVisible();
    page.on("dialog", (dialog) => dialog.accept());
    // Refreshing the plaza after creating an account keeps what is typed in other forms.
    await page.getByLabel("Ubicación en la plaza").fill("Local 12");
    await page.getByLabel("Nombre de quien administra").fill("Gerencia Ribera");
    await page.getByLabel("Correo de quien administra").fill("gerencia.ribera@demo.com");
    await page.getByRole("button", { name: "Crear cuenta de administración" }).click();
    const cards = page.getByTestId("temporary-password-card");
    await expect(cards).toHaveCount(1);
    await expect(page.getByRole("status").filter({ hasText: "Contraseña temporal de Gerencia Ribera lista para entregar" })).toHaveCount(1);
    await expect(page.getByText("no se volverá a mostrar")).toBeVisible();
    const password = (await cards.first().getByTestId("temporary-password").textContent())?.trim() ?? "";
    expect(password).toHaveLength(20);
    await expect(page.getByText("Contraseña temporal sin cambiar")).toBeVisible();
    await expect(page.getByLabel("Ubicación en la plaza")).toHaveValue("Local 12");

    // A second account created right away does not hide the first password.
    await page.getByLabel("Nombre del local").fill("Papelería Faro");
    await page.getByLabel("Categoría").fill("Papelería");
    await page.getByLabel("Nombre del responsable").fill("Responsable Faro");
    await page.getByLabel("Correo del responsable").fill("faro@demo.com");
    await page.getByRole("button", { name: "Crear locatario" }).click();
    await expect(cards).toHaveCount(2);
    await expect(cards.nth(0)).toContainText("Gerencia Ribera");
    await expect(cards.nth(0).getByTestId("temporary-password")).toHaveText(password);
    await expect(cards.nth(1)).toContainText("Papelería Faro");
    const retailerPassword = (await cards.nth(1).getByTestId("temporary-password").textContent())?.trim() ?? "";
    expect(retailerPassword).toHaveLength(20);
    expect(retailerPassword).not.toBe(password);
    // Each one is dismissed on its own.
    await cards.nth(0).getByRole("button", { name: "Ya la entregué" }).click();
    await expect(cards).toHaveCount(1);
    await expect(cards.first()).toContainText("Papelería Faro");
    await cards.first().getByRole("button", { name: "Ya la entregué" }).click();
    await expect(cards).toHaveCount(0);

    await page.getByRole("button", { name: "Desactivar Papelería Faro" }).click();
    await expect(page.getByRole("button", { name: "Activar Papelería Faro" })).toBeVisible();

    // The new admin must replace the temporary password before using the panel.
    const adminPage = await page.context().newPage();
    const changeTemporary = async (temporary: string, definitive: string) => {
      await adminPage.goto("/admin");
      await adminPage.getByLabel("Correo").fill("gerencia.ribera@demo.com");
      await adminPage.getByLabel("Contraseña").fill(temporary);
      await adminPage.getByRole("button", { name: "Ingresar" }).click();
      await expect(adminPage).toHaveURL(/\/admin\/contrasena$/);
      await adminPage.getByLabel("Contraseña temporal").fill(temporary);
      await adminPage.getByLabel(/^Contraseña nueva/).fill(definitive);
      await adminPage.getByLabel("Confirma la contraseña nueva").fill(definitive);
      await adminPage.getByRole("button", { name: "Guardar contraseña" }).click();
      // The change revokes the old token; the page keeps working with the new one.
      await expect(adminPage).toHaveURL(/\/admin\/dashboard$/);
      await expect(adminPage.getByTestId("plaza-name")).toHaveText("Plaza Ribera");
    };
    await changeTemporary(password, "ribera-nueva-2026");
    await adminPage.reload();
    await expect(adminPage.getByTestId("plaza-name")).toHaveText("Plaza Ribera");

    // A new temporary password closes the admin's open session and must be changed again.
    await page.getByRole("button", { name: "Generar nueva contraseña temporal para Gerencia Ribera" }).click();
    await expect(cards).toHaveCount(1);
    const resetPassword = (await cards.first().getByTestId("temporary-password").textContent())?.trim() ?? "";
    expect(resetPassword).toHaveLength(20);
    await adminPage.reload();
    await expect(adminPage).toHaveURL(/\/admin$/);
    await changeTemporary(resetPassword, "ribera-otra-2026");
    await cards.first().getByRole("button", { name: "Ya la entregué" }).click();

    // Suspending the plaza closes that admin's session with a clear reason.
    await page.getByRole("button", { name: "Suspender plaza" }).click();
    await expect(page.getByText("Suspendida").first()).toBeVisible();
    await adminPage.reload();
    await expect(adminPage).toHaveURL(/\/admin$/);
    await adminPage.getByLabel("Correo").fill("gerencia.ribera@demo.com");
    await adminPage.getByLabel("Contraseña").fill("ribera-otra-2026");
    await adminPage.getByRole("button", { name: "Ingresar" }).click();
    await expect(adminPage.getByRole("alert").filter({ hasText: "Tu plaza está suspendida. Comunícate con el equipo de Loyvanta." }).first()).toBeVisible();

    // A suspended plaza is not offered to members.
    await adminPage.goto("/miembro");
    await expect(adminPage.getByLabel("Plaza").locator("option", { hasText: "Plaza Alameda" })).toHaveCount(1);
    await expect(adminPage.getByLabel("Plaza").locator("option", { hasText: "Plaza Ribera" })).toHaveCount(0);
    // A link or a remembered choice for the suspended plaza says it is no longer available.
    await adminPage.goto("/miembro?plaza=plaza-ribera");
    await expect(adminPage.getByText("La plaza que elegiste ya no está disponible")).toBeVisible();
    // No other plaza is preselected; the notice goes away once one is chosen.
    await expect(adminPage.getByLabel("Plaza")).toHaveValue("");
    await adminPage.getByLabel("Plaza").selectOption(DEMO_PLAZA);
    await expect(adminPage.getByText("La plaza que elegiste ya no está disponible")).toHaveCount(0);
    // Member sign-in in that plaza is refused with the plaza reason, without revealing accounts.
    const suspendedLogin = await request.post(`${E2E_API_URL}/auth/login`, {
      data: { plazaSlug: "plaza-ribera", email: "nadie@demo.com", password: "demo1234" },
    });
    expect(suspendedLogin.status()).toBe(403);
    expect((await suspendedLogin.json()).code).toBe("PLAZA_SUSPENDED");
  });

  test("el código TOTP admite solo 6 dígitos (también pegado con espacio), recibe el foco y su error queda enlazado al campo", async ({ page }) => {
    await page.goto("/superadmin");
    await page.getByLabel("Correo").fill(SUPERADMIN.email);
    await page.getByLabel("Contraseña").fill(SUPERADMIN.password);
    await page.getByRole("button", { name: "Ingresar" }).click();
    const code = page.getByLabel("Código de 6 dígitos de tu app de autenticación");
    await expect(code).toBeFocused();
    // Asking for the code is not shown as an error.
    await expect(page.locator("#sa-login-error")).toHaveCount(0);
    await code.pressSequentially("12a3456789");
    await expect(code).toHaveValue("123456");
    // Pasted with a space (as some authenticator apps copy it).
    await code.fill("123 456");
    await expect(code).toHaveValue("123456");
    await expect(page.getByText("Por seguridad, tu sesión de plataforma solo vale en esta pestaña.")).toBeVisible();
    await page.getByRole("button", { name: "Ingresar" }).click();
    await expect(page.locator("#sa-login-error")).toContainText("no es válido");
    await expect(code).toHaveAttribute("aria-invalid", "true");
    await expect(code).toHaveAttribute("aria-describedby", "sa-login-error");
  });
});
