import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { formatMultiplier, hasMultiplier, multiplierBadge } from "../app/lib/multiplier.ts";

test("el multiplicador se muestra con un decimal como máximo", () => {
  assert.equal(formatMultiplier(1), "1");
  assert.equal(formatMultiplier(2), "2");
  assert.equal(formatMultiplier(1.5), "1.5");
  assert.equal(formatMultiplier(1.25), "1.3");
  assert.equal(formatMultiplier(2.9999999), "3");
  assert.equal(formatMultiplier(0.1 + 0.2), "0.3");
});

test("la insignia «★ GANA {n}x» aparece solo cuando el multiplicador es mayor que 1", () => {
  assert.equal(multiplierBadge(1), null);
  assert.equal(multiplierBadge(0.5), null);
  assert.equal(multiplierBadge(1.04), null);
  assert.equal(multiplierBadge(Number.NaN), null);
  assert.equal(multiplierBadge(1.5), "★ GANA 1.5x");
  assert.equal(multiplierBadge(2), "★ GANA 2x");
  assert.equal(multiplierBadge(3.333), "★ GANA 3.3x");
  assert.equal(hasMultiplier(1.05), true);
});

test("web y app móvil usan el mismo helper", () => {
  const web = readFileSync(new URL("../app/lib/multiplier.ts", import.meta.url), "utf8");
  const mobile = readFileSync(new URL("../../mobile/src/lib/multiplier.ts", import.meta.url), "utf8");
  assert.equal(mobile, web);
});
