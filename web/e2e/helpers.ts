import { expect, type Page } from "@playwright/test";

// Demo accounts created by server/prisma/seed.ts (see README).
export const PASSWORD = "demo1234";
export const accounts = {
  miembro: { email: "javier@demo.com", path: "/miembro", home: /\/miembro\/dashboard$/ },
  comercio: { email: "retailer@demo.com", path: "/comercio", home: /\/comercio\/dashboard$/ },
  admin: { email: "admin@demo.com", path: "/admin", home: /\/admin\/plaza$/ },
} as const;

export const loginHeadings = {
  miembro: "Mi membresía",
  comercio: "Panel de comercio",
  admin: "Portal de administración de la plaza",
} as const;

export type Role = keyof typeof accounts;

export async function login(page: Page, role: Role, email: string = accounts[role].email) {
  await page.goto(accounts[role].path);
  await expect(page.getByRole("heading", { name: loginHeadings[role] })).toBeVisible();
  await page.getByLabel("Correo").fill(email);
  await page.getByLabel("Contraseña").fill(PASSWORD);
  await page.getByRole("button", { name: "Ingresar" }).click();
  await expect(page).toHaveURL(accounts[role].home);
}
