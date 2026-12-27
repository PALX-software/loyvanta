// Distancias del directorio de la app móvil (mobile/src/lib/geo.ts).
import assert from "node:assert/strict";
import { test } from "node:test";
import { withDistance } from "../../mobile/src/lib/geo.ts";

test("ordena los locales por cercanía y deja al final los que no tienen ubicación", () => {
  const here = { latitude: 19.4407, longitude: -99.2043 };
  const stores = [
    { name: "Sin ubicación", latitude: null, longitude: null },
    { name: "Lejos", latitude: 19.4497, longitude: -99.2043 },
    { name: "Aquí", ...here },
  ];
  const result = withDistance(stores, here);
  assert.deepEqual(result.map((s) => s.name), ["Aquí", "Lejos", "Sin ubicación"]);
  assert.equal(result[0].distanceMeters, 0);
  // 0.009 grados de latitud son cerca de un kilómetro.
  assert.ok(Math.abs(result[1].distanceMeters - 1001) < 5);
  assert.equal(result[2].distanceMeters, null);
});
