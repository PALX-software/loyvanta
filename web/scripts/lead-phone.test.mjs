import assert from "node:assert/strict";
import { test } from "node:test";
import { isValidPhone } from "../app/components/landing/leadIntent.ts";

test("el teléfono del formulario exige al menos 7 dígitos, como el servidor", () => {
  for (const ok of ["+52 222 123 4567", "222 123 4", "(55) 1234-5678", "5512345"]) assert.equal(isValidPhone(ok), true, ok);
  for (const bad of ["+++ ---", "(1) 2-3", "123 45-6", "+52 () () ()", "55-12-ab", ""]) assert.equal(isValidPhone(bad), false, bad);
});
