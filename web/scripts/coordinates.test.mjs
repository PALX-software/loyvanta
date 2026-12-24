import assert from "node:assert/strict";
import { test } from "node:test";
import { formatCoordinates, parseCoordinates } from "../app/lib/coordinates.ts";

test("lee las coordenadas como las copia Google Maps", () => {
  assert.deepEqual(parseCoordinates("19.0414, -98.2063"), { latitude: 19.0414, longitude: -98.2063 });
  assert.deepEqual(parseCoordinates(" (19.0414,-98.2063) "), { latitude: 19.0414, longitude: -98.2063 });
  assert.equal(formatCoordinates({ latitude: 19.0414, longitude: -98.2063 }), "19.041400, -98.206300");
});

test("rechaza lo que no son coordenadas o está fuera de rango", () => {
  for (const bad of ["", "19.0414", "Nivel 2 - L204", "-98.2063, 19.0414", "19.04, 181", "19,0414, -98,2063", "1e1, 2"]) {
    assert.equal(parseCoordinates(bad), null, bad);
  }
});
