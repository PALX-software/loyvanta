import { expect, test, type APIRequestContext, type Page, type Route } from "@playwright/test";
import { E2E_API_URL } from "./env";
import { login, PASSWORD, DEMO_PLAZA } from "./helpers";

// Se usa a Ana (EV-4471-QW2) para no alterar el saldo de Javier que validan otras pruebas.
const MEMBER = { email: "ana@demo.com", code: "EV-4471-QW2" };
const AWARD = "**/retailer/points/award";
const KEY_REUSED = "Esta clave de idempotencia ya se usó para otra compra";

async function memberPoints(request: APIRequestContext) {
  const auth = await request.post(`${E2E_API_URL}/auth/login`, { data: { plazaSlug: DEMO_PLAZA, email: MEMBER.email, password: PASSWORD } });
  expect(auth.ok()).toBeTruthy();
  const { token } = await auth.json();
  const wallet = await request.get(`${E2E_API_URL}/wallet`, { headers: { Authorization: `Bearer ${token}` } });
  expect(wallet.ok()).toBeTruthy();
  return (await wallet.json()).points as number;
}

/** Fills the form without folio (so a retry is offered) and reaches the review step. */
async function reviewPurchase(page: Page, amount = "10") {
  await login(page, "comercio");
  await page.getByRole("link", { name: /Registrar compra/ }).first().click();
  await page.getByLabel("Código de socio").fill(MEMBER.code);
  await page.getByLabel("Monto del ticket (MXN)").fill(amount);
  await page.getByRole("button", { name: "Revisar compra" }).click();
  await expect(page.getByRole("heading", { name: "Confirma los datos del ticket" })).toBeVisible();
}

const json = (route: Route, status: number, error: string, code?: string) =>
  route.fulfill({ status, contentType: "application/json", body: JSON.stringify(code ? { error, code } : { error }) });

test.describe("Registrar compra: reintentos de un registro sin confirmar", () => {
  test("un 429 al reintentar mantiene la misma clave y el reintento acredita una sola vez", async ({ page, request }) => {
    const before = await memberPoints(request);
    const keys: string[] = [];
    let call = 0;
    await page.route(AWARD, async (route) => {
      keys.push((await route.request().headerValue("idempotency-key")) ?? "");
      call += 1;
      if (call === 1) {
        // The award reaches the API and is credited, but the response is lost.
        await route.fetch();
        return route.abort("failed");
      }
      if (call === 2) return json(route, 429, "Too many requests");
      return route.continue();
    });

    await reviewPurchase(page);
    await page.getByRole("button", { name: "Confirmar y acreditar puntos" }).click();
    await expect(page.getByRole("heading", { name: "Registro sin confirmar" })).toBeVisible();
    const credited = (await memberPoints(request)) - before;
    expect(credited).toBeGreaterThan(0);

    await page.getByRole("button", { name: "Reintentar registro" }).click();
    await expect(page.getByRole("alert").filter({ hasText: "Hay demasiadas solicitudes" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Registro sin confirmar" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Revisar compra" })).toHaveCount(0);

    await page.getByRole("button", { name: "Reintentar registro" }).click();
    await expect(page.getByRole("heading", { name: "Compra registrada" })).toBeVisible();
    await expect(page.getByRole("status").getByText(`+${credited} pts acreditados`)).toBeVisible();

    expect(keys).toHaveLength(3);
    expect(keys[0]).not.toBe("");
    expect(new Set(keys).size).toBe(1);
    expect(await memberPoints(request)).toBe(before + credited);
  });

  test("la clave usada para otra compra es un rechazo definitivo con su propio mensaje", async ({ page, request }) => {
    const before = await memberPoints(request);
    let call = 0;
    await page.route(AWARD, (route) => {
      call += 1;
      return call === 1 ? route.abort("failed") : json(route, 409, KEY_REUSED, "IDEMPOTENCY_MISMATCH");
    });

    await reviewPurchase(page);
    await page.getByRole("button", { name: "Confirmar y acreditar puntos" }).click();
    await expect(page.getByRole("heading", { name: "Registro sin confirmar" })).toBeVisible();
    await page.getByRole("button", { name: "Reintentar registro" }).click();
    await expect(page.getByRole("heading", { name: "No se acreditaron puntos" })).toBeVisible();
    await expect(page.getByRole("alert").filter({ hasText: "coincide con otra compra ya guardada" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Reintentar registro" })).toHaveCount(0);
    expect(await memberPoints(request)).toBe(before);
  });

  test("si el reintento recibe 401, el inicio de sesión pide verificar la compra", async ({ page }) => {
    let call = 0;
    await page.route(AWARD, (route) => {
      call += 1;
      return call === 1 ? route.abort("failed") : json(route, 401, "Tu sesión no es válida o ya venció. Inicia sesión de nuevo.");
    });

    await reviewPurchase(page);
    await page.getByRole("button", { name: "Confirmar y acreditar puntos" }).click();
    await expect(page.getByRole("heading", { name: "Registro sin confirmar" })).toBeVisible();
    await page.getByRole("button", { name: "Reintentar registro" }).click();
    await expect(page).toHaveURL(/\/comercio\/?\?verificar=1$/);
    await expect(page.getByRole("alert").filter({ hasText: "revisa si se completó" })).toBeVisible();
  });
});

test.describe("Asistente", () => {
  test("cerrar sesión durante una pregunta no pide verificar una operación", async ({ page }) => {
    await login(page, "comercio");
    await page.goto("/comercio/dashboard/asistente");
    let asked: () => void = () => {};
    const askedPromise = new Promise<void>((resolve) => { asked = resolve; });
    // Keep the question in flight until the page closes.
    await page.route("**/assistant/chat", () => asked());

    await page.getByLabel("Pregunta para el asistente").fill("¿Cuántas visitas tuve hoy?");
    await page.getByRole("button", { name: "ENVIAR" }).click();
    await askedPromise;
    await page.getByRole("button", { name: "Cerrar sesión" }).click();
    await expect(page).toHaveURL(/\/comercio\/?$/);
    await expect(page.getByRole("heading", { name: "Portal del locatario" })).toBeVisible();
    await expect(page.getByText("revisa si se completó")).toHaveCount(0);
  });

  test("recorta a 2000 caracteres los mensajes del historial", async ({ page }) => {
    await login(page, "comercio");
    await page.goto("/comercio/dashboard/asistente");
    const bodies: { messages: { role: string; content: string }[] }[] = [];
    await page.route("**/assistant/chat", (route) => {
      bodies.push(route.request().postDataJSON());
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ runId: `run-${bodies.length}`, reply: `${"x".repeat(2500)} FIN-${bodies.length}` }),
      });
    });

    const question = page.getByLabel("Pregunta para el asistente");
    await question.fill("Primera pregunta");
    await page.getByRole("button", { name: "ENVIAR" }).click();
    await expect(page.getByText("FIN-1")).toBeVisible();
    await question.fill("Segunda pregunta");
    await page.getByRole("button", { name: "ENVIAR" }).click();
    await expect(page.getByText("FIN-2")).toBeVisible();

    expect(bodies).toHaveLength(2);
    expect(bodies[1].messages.map((m) => m.role)).toEqual(["user", "assistant", "user"]);
    expect(bodies[1].messages[1].content).toHaveLength(2000);
    for (const m of bodies[1].messages) expect(m.content.length).toBeLessThanOrEqual(2000);
  });
});
