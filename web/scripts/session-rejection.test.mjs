// Qué respuestas de la API cierran la sesión en la web (app/lib/sessionRejection.ts).
import assert from "node:assert/strict";
import { test } from "node:test";
import { hasClosedReason, isPlazaClosed, isSessionRejected } from "../app/lib/sessionRejection.ts";

test("401 siempre cierra la sesión", () => {
  assert.equal(isSessionRejected(401, undefined), true);
  assert.equal(isSessionRejected(401, "ALGO", "Tu sesión no es válida o ya venció."), true);
});

test("403 con código FORBIDDEN (token de otro rol) cierra la sesión", () => {
  assert.equal(isSessionRejected(403, "FORBIDDEN", "No tienes permiso para realizar esta acción."), true);
});

test("403 por plaza suspendida o inactiva cierra la sesión", () => {
  assert.equal(isSessionRejected(403, "PLAZA_SUSPENDED", "Esta plaza está suspendida."), true);
  assert.equal(isSessionRejected(403, "PLAZA_INACTIVE", "Esta plaza todavía no está activa."), true);
  assert.equal(isPlazaClosed("PLAZA_SUSPENDED"), true);
  assert.equal(isPlazaClosed("FORBIDDEN"), false);
  assert.equal(isPlazaClosed(undefined), false);
});

test("403 por comercio desactivado cierra la sesión del locatario y muestra el motivo", () => {
  assert.equal(isSessionRejected(403, "STORE_INACTIVE", "Tu comercio está desactivado. Comunícate con la administración de tu plaza."), true);
  assert.equal(hasClosedReason("STORE_INACTIVE"), true);
  assert.equal(hasClosedReason("PLAZA_SUSPENDED"), true);
  assert.equal(isPlazaClosed("STORE_INACTIVE"), false);
  assert.equal(hasClosedReason("FORBIDDEN"), false);
  assert.equal(hasClosedReason(undefined), false);
});

test("403 de reglas de negocio no cierra la sesión", () => {
  assert.equal(isSessionRejected(403, "PASSWORD_CHANGE_REQUIRED", "Cambia tu contraseña temporal para continuar."), false);
  assert.equal(isSessionRejected(403, undefined, "Comercio inactivo"), false);
  assert.equal(isSessionRejected(403, undefined), false);
});

test("compatibilidad: la API anterior respondía «Forbidden» sin código", () => {
  assert.equal(isSessionRejected(403, undefined, "Forbidden"), true);
  // Con un código distinto manda el código, aunque el texto coincida.
  assert.equal(isSessionRejected(403, "PASSWORD_CHANGE_REQUIRED", "Forbidden"), false);
});

test("otros estados no cierran la sesión", () => {
  for (const status of [400, 404, 409, 429, 500]) assert.equal(isSessionRejected(status, "FORBIDDEN", "Forbidden"), false);
});
