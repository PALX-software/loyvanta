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
    await expect(page.getByLabel("Código de tu app de autenticación")).toBeVisible();
    await page.getByLabel("Código de tu app de autenticación").fill(totp(DEMO_TOTP_SECRET));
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
    await page.getByLabel("Nombre de quien administra").fill("Gerencia Ribera");
    await page.getByLabel("Correo de quien administra").fill("gerencia.ribera@demo.com");
    await page.getByRole("button", { name: "Crear cuenta de administración" }).click();
    const temporary = page.getByTestId("temporary-password");
    await expect(temporary).toBeVisible();
    await expect(page.getByText("no se volverá a mostrar")).toBeVisible();
    const password = (await temporary.textContent())?.trim() ?? "";
    expect(password).toHaveLength(20);
    await page.getByRole("button", { name: "Ya la guardé" }).click();
    await expect(temporary).toHaveCount(0);

    await page.getByLabel("Nombre del local").fill("Papelería Faro");
    await page.getByLabel("Categoría").fill("Papelería");
    await page.getByLabel("Nombre del responsable").fill("Responsable Faro");
    await page.getByLabel("Correo del responsable").fill("faro@demo.com");
    await page.getByRole("button", { name: "Crear locatario" }).click();
    await expect(page.getByTestId("temporary-password")).toBeVisible();
    await page.getByRole("button", { name: "Ya la guardé" }).click();
    await page.getByRole("button", { name: "Desactivar Papelería Faro" }).click();
    await expect(page.getByRole("button", { name: "Activar Papelería Faro" })).toBeVisible();

    // The new admin must replace the temporary password before using the panel.
    const adminPage = await page.context().newPage();
    await adminPage.goto("/admin");
    await adminPage.getByLabel("Correo").fill("gerencia.ribera@demo.com");
    await adminPage.getByLabel("Contraseña").fill(password);
    await adminPage.getByRole("button", { name: "Ingresar" }).click();
    await expect(adminPage).toHaveURL(/\/admin\/contrasena$/);
    await adminPage.getByLabel("Contraseña temporal").fill(password);
    await adminPage.getByLabel("Contraseña nueva", { exact: true }).fill("ribera-nueva-2026");
    await adminPage.getByLabel("Confirma la contraseña nueva").fill("ribera-nueva-2026");
    await adminPage.getByRole("button", { name: "Guardar contraseña" }).click();
    await expect(adminPage).toHaveURL(/\/admin\/dashboard$/);
    await expect(adminPage.getByTestId("plaza-name")).toHaveText("Plaza Ribera");

    // Suspending the plaza closes that admin's session with a clear reason.
    page.on("dialog", (dialog) => dialog.accept());
    await page.getByRole("button", { name: "Suspender plaza" }).click();
    await expect(page.getByText("Suspendida").first()).toBeVisible();
    await adminPage.reload();
    await expect(adminPage).toHaveURL(/\/admin$/);
    await adminPage.getByLabel("Correo").fill("gerencia.ribera@demo.com");
    await adminPage.getByLabel("Contraseña").fill("ribera-nueva-2026");
    await adminPage.getByRole("button", { name: "Ingresar" }).click();
    await expect(adminPage.getByRole("alert").filter({ hasText: "suspendida" }).first()).toBeVisible();

    // A suspended plaza is not offered to members.
    await adminPage.goto("/miembro");
    await expect(adminPage.getByLabel("Plaza").locator("option", { hasText: "Plaza Alameda" })).toHaveCount(1);
    await expect(adminPage.getByLabel("Plaza").locator("option", { hasText: "Plaza Ribera" })).toHaveCount(0);
  });
});
