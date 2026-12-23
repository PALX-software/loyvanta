// Identificador propuesto para una plaza nueva (app/lib/slug.ts).
import assert from "node:assert/strict";
import { test } from "node:test";
import { slugFromName } from "../app/lib/slug.ts";

test("minúsculas, sin acentos y con guiones", () => {
  assert.equal(slugFromName("Plaza Río Ñuñoa"), "plaza-rio-nunoa");
  assert.equal(slugFromName("  ¡Plaza  Centro!  "), "plaza-centro");
});

test("el recorte a 48 caracteres no deja un guion al final", () => {
  const name = `${"a".repeat(47)} centro`;
  const slug = slugFromName(name);
  assert.equal(slug, "a".repeat(47));
  assert.ok(!slug.endsWith("-"));
  assert.ok(slug.length <= 48);
});
