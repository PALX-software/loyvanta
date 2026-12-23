// Pruebas unitarias sin dependencias: `node --test scripts/` (Node 22 quita los tipos de .ts).
import assert from "node:assert/strict";
import { test } from "node:test";
import { apiErrorMessage } from "../app/lib/apiError.ts";

test("un error de texto se muestra tal cual", () => {
  assert.equal(apiErrorMessage({ error: "Correo ya registrado" }, 409), "Correo ya registrado");
});

test("un error de zod con fieldErrors no se muestra como [object Object]", () => {
  const body = {
    error: {
      formErrors: [],
      fieldErrors: { logoUrl: ["La imagen debe subirse con el botón de carga"], tagline: ["Too big: expected string to have <=120 characters"] },
    },
  };
  const message = apiErrorMessage(body, 400);
  assert.ok(!message.includes("[object Object]"));
  assert.equal(message, "Logotipo: La imagen debe subirse con el botón de carga. Lema: revisa este dato.");
});

test("formErrors propios se conservan y los de zod en inglés se traducen", () => {
  assert.equal(apiErrorMessage({ error: { formErrors: ["Datos incompletos"], fieldErrors: {} } }, 400), "Datos incompletos.");
  assert.equal(apiErrorMessage({ error: { formErrors: ["Invalid input"], fieldErrors: {} } }, 400), "Revisa los datos enviados.");
  assert.equal(apiErrorMessage({ error: { formErrors: [], fieldErrors: {} } }, 400), "Revisa los datos e intenta de nuevo.");
});

test("sin cuerpo usa un texto genérico en español", () => {
  assert.equal(apiErrorMessage({}, 503), "No se pudo completar la solicitud (503).");
  assert.equal(apiErrorMessage(null, 500), "No se pudo completar la solicitud (500).");
  assert.equal(apiErrorMessage({ error: { unexpected: true } }, 400), "Revisa los datos e intenta de nuevo.");
});

test("API actual: error en texto con details de zod usa el detalle por campo", () => {
  const body = {
    error: "Revisa estos datos: correo, contraseña.",
    code: "VALIDATION_ERROR",
    details: { formErrors: [], fieldErrors: { email: ["Invalid email address"], password: ["La contraseña es muy corta"] } },
  };
  assert.equal(apiErrorMessage(body, 400), "Correo: revisa este dato. Contraseña: La contraseña es muy corta.");
});

test("API actual: si details no aporta nada se muestra el texto de error", () => {
  const body = { error: "Revisa los datos enviados e intenta de nuevo.", details: { formErrors: [], fieldErrors: {} } };
  assert.equal(apiErrorMessage(body, 400), "Revisa los datos enviados e intenta de nuevo.");
  assert.equal(apiErrorMessage({ error: "Texto", details: null }, 400), "Texto");
});
