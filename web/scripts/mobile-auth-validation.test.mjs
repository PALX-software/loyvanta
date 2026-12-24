// Validación de registro e inicio de sesión de la app móvil (mobile/src/lib/authValidation.ts).
import assert from "node:assert/strict";
import { test } from "node:test";
import { loginError, noticeError, registerError } from "../../mobile/src/lib/authValidation.ts";

test("registro: nombre, correo y contraseña con mensajes en español", () => {
  assert.equal(registerError("A", "ana@test.com", "secret123"), "Escribe tu nombre (al menos 2 letras).");
  assert.equal(registerError("  Ana ", "ana@test", "secret123"), "Escribe un correo electrónico válido.");
  assert.equal(registerError("Ana", "ana@test.com", "12345"), "La contraseña debe tener al menos 6 caracteres.");
  assert.equal(registerError("Ana", " ana@test.com ", "123456"), null);
});

test("inicio de sesión: correo válido y contraseña no vacía", () => {
  assert.equal(loginError("no-es-correo", "x"), "Escribe un correo electrónico válido.");
  assert.equal(loginError("ana@test.com", ""), "Escribe tu contraseña.");
  assert.equal(loginError("ana@test.com", "x"), null);
});

test("registro: con el aviso publicado pide confirmar la edad", () => {
  assert.match(noticeError(null, true), /aviso de privacidad/);
  assert.equal(noticeError({ version: null }, false), null);
  assert.match(noticeError({ version: "2026-12-24" }, false), /18 años/);
  assert.equal(noticeError({ version: "2026-12-24" }, true), null);
});
