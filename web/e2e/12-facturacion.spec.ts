import { expect, test } from "@playwright/test";

const cors = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*" };
const UUID = "6F9619FF-8B86-D011-B42D-00CF4FC964FF";
const base = { planName: "Plan Pro", period: "MONTHLY", paidAt: "2027-01-24T18:00:00Z", status: "APPROVED", base: 590, iva: 94.4, total: 684.4, invoiceUuid: null, invoiceTaxId: null, replacedInvoiceUuids: [] };

// La demo no tiene cobros: las respuestas de la API son simuladas (las reales se prueban en
// server/test/businessInvoicing.test.ts).
test("plataforma: registra el folio de un cobro con datos fiscales y el de una factura global", async ({ page }) => {
  const pending = [
    { ...base, id: "a", plaza: "Plaza Alameda", store: "Raíz Bienestar", providerPaymentId: "101", taxProfile: { taxId: "GODE561231GR8", legalName: "ESTEBAN GODINEZ", taxRegime: "612 Personas Físicas con Actividades Empresariales y Profesionales", postalCode: "72023", cfdiUse: "G03 Gastos en general", email: "facturas@ejemplo.com" } },
    { ...base, id: "b", plaza: "Plaza Alameda", store: null, planName: "Plan Plaza", providerPaymentId: "102", taxProfile: null },
  ];
  const sent: unknown[] = [];
  await page.route(/\/superadmin\/billing\/check$/, (route) => route.fulfill({ headers: cors, json: { checked: 2, failed: 0, remaining: 0 } }));
  await page.route(/\/superadmin\/billing\/payments/, (route) => {
    const request = route.request();
    if (request.method() === "OPTIONS") return route.fulfill({ status: 204, headers: cors });
    if (request.method() === "POST") {
      sent.push(request.postDataJSON());
      if (sent.length === 1) return route.fulfill({ status: 409, headers: cors, json: { error: "Ese folio fiscal ya está registrado en otro cobro.", code: "INVOICE_USED" } });
      pending.shift();
      return route.fulfill({ headers: cors, json: { ok: true } });
    }
    return route.fulfill({ headers: cors, json: { page: 1, pages: 1, total: pending.length, payments: pending } });
  });
  let sentAt: string | null = null;
  await page.route(/\/superadmin\/billing\/renewals/, (route) => {
    if (route.request().method() === "POST") {
      sentAt = "2027-01-18T18:00:00Z";
      return route.fulfill({ headers: cors, json: { sent: 1, failed: 0, withoutAccount: 0, remaining: 0 } });
    }
    const renewal = { id: "r", plaza: "Plaza Alameda", store: "Café Norte", planName: "Plan Pro", total: 684.4, renewsAt: "2027-01-24T18:00:00Z", sentAt, due: !sentAt, late: false };
    return route.fulfill({ headers: cors, json: { mailReady: true, renewals: [renewal] } });
  });
  await page.addInitScript(() => sessionStorage.setItem("loyvanta_superadmin_token", "prueba"));
  await page.goto("/superadmin/facturacion");

  await page.getByRole("button", { name: "Comprobar cobros en Mercado Pago" }).click();
  await expect(page.getByText("Los cobros están al día con Mercado Pago.")).toBeVisible();

  const renewals = page.getByRole("region", { name: "Próximas renovaciones" });
  await expect(renewals.getByText("Aviso pendiente")).toBeVisible();
  await renewals.getByRole("button", { name: "Enviar avisos pendientes" }).click();
  await expect(page.getByText("Se envió 1 aviso.")).toBeVisible();
  await expect(renewals.getByText("Avisado el 18 de enero")).toBeVisible();
  await expect(renewals.getByRole("button")).toHaveCount(0);

  const first = page.getByRole("listitem").filter({ hasText: "Raíz Bienestar" });
  await first.getByLabel("Folio fiscal (UUID)").fill(UUID);
  await first.getByRole("button", { name: "Registrar factura" }).click();
  await expect(first.getByRole("alert")).toHaveText("Ese folio fiscal ya está registrado en otro cobro.");
  await first.getByRole("button", { name: "Registrar factura" }).click();
  await expect(page.getByText("Registramos la factura de Raíz Bienestar.")).toBeVisible();

  const second = page.getByRole("listitem").filter({ hasText: "Sin datos fiscales" });
  await expect(second.getByLabel("Factura a nombre de")).toHaveValue("XAXX010101000");
  await second.getByLabel("Factura a nombre de").selectOption("OTRO");
  await second.getByLabel("RFC que aparece en la factura").fill("abc010203ab1");
  await second.getByLabel("Folio fiscal (UUID)").fill(UUID);
  await second.getByRole("button", { name: "Registrar factura" }).click();
  await expect(page.getByText("No hay cobros por facturar.")).toBeVisible();
  const body = { uuid: UUID, otherTaxId: false, previousUuid: null, refunded: false };
  expect(sent).toEqual([{ ...body, taxId: "GODE561231GR8" }, { ...body, taxId: "GODE561231GR8" }, { ...body, taxId: "ABC010203AB1", otherTaxId: true }]);
});
