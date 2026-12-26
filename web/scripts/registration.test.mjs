import assert from "node:assert/strict";
import { test } from "node:test";
import { registrationError } from "../app/lib/registration.ts";

const ok = { plazaSlug: "plaza-centro", name: "Ana", email: "ana@correo.mx", password: "secreta", adult: true };

test("acepta un registro completo", () => {
  assert.equal(registrationError(ok), null);
  assert.equal(registrationError({ ...ok, email: " ana@correo.mx " }), null);
});

test("indica el primer dato que falta", () => {
  assert.match(registrationError({ ...ok, plazaSlug: "" }), /plaza/);
  assert.match(registrationError({ ...ok, name: " A " }), /nombre/);
  assert.match(registrationError({ ...ok, email: "ana@correo" }), /correo/);
  assert.match(registrationError({ ...ok, password: "12345" }), /6 caracteres/);
  assert.match(registrationError({ ...ok, adult: false }), /18 años/);
});
