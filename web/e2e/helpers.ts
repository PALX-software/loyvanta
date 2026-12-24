import { createHmac } from "node:crypto";
import { expect, type Page } from "@playwright/test";

// Demo accounts created by server/prisma/seed.ts (see README). They belong to Plaza Alameda;
// Plaza Mirador has its own accounts (javier@demo.com also exists there, with another balance).
export const PASSWORD = "demo1234";
export const DEMO_PLAZA = "plaza-alameda";
export const OTHER_PLAZA = "plaza-mirador";
export const accounts = {
  miembro: { email: "javier@demo.com", path: "/miembro", home: /\/miembro\/dashboard$/ },
  comercio: { email: "retailer@demo.com", path: "/comercio", home: /\/comercio\/dashboard$/ },
  admin: { email: "admin@demo.com", path: "/admin", home: /\/admin\/dashboard$/ },
} as const;

export const loginHeadings = {
  miembro: "Mi membresía",
  comercio: "Portal del locatario",
  admin: "Portal de administración de la plaza",
} as const;

export type Role = keyof typeof accounts;

export async function login(page: Page, role: Role, email: string = accounts[role].email, plaza: string = DEMO_PLAZA) {
  await page.goto(accounts[role].path);
  await expect(page.getByRole("heading", { name: loginHeadings[role] })).toBeVisible();
  // Members choose their plaza; admin and retailer accounts belong to exactly one.
  if (role === "miembro") await page.getByLabel("Plaza").selectOption(plaza);
  await page.getByLabel("Correo").fill(email);
  await page.getByLabel("Contraseña").fill(PASSWORD);
  await page.getByRole("button", { name: "Ingresar" }).click();
  await expect(page).toHaveURL(accounts[role].home);
}

// Demo superadmin created by server/prisma/seed.ts. The TOTP secret is the demo-only value in
// server/prisma/demoSecrets.ts; production superadmins are created with `npm run superadmin:create`.
export const SUPERADMIN = { email: "superadmin@demo.com", password: "demo-superadmin-1234" };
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

export const superadminCode = () => totp(DEMO_TOTP_SECRET);

/** Lo que exige el registro con el aviso para socios publicado (playwright.config.ts). */
export const NOTICE = { noticeVersion: "2026-12-24", adult: true };
