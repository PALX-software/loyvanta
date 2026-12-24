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
