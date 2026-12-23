import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { assertPublicReleaseReady } from "./public-release.mjs";

function exportWith(html) {
  const dir = mkdtempSync(join(tmpdir(), "loyvanta-release-"));
  mkdirSync(join(dir, "aviso-de-privacidad"));
  writeFileSync(join(dir, "aviso-de-privacidad", "index.html"), html);
  return dir;
}

test("con LOYVANTA_PUBLIC_RELEASE=1 falla si quedan datos pendientes", () => {
  for (const marker of ["[correo de privacidad pendiente]", "[domicilio pendiente]"]) {
    const dir = exportWith(`<p>Escribe a <mark>${marker}</mark></p>`);
    try {
      assert.throws(() => assertPublicReleaseReady(dir, { LOYVANTA_PUBLIC_RELEASE: "1" }), /datos pendientes/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

test("sin la variable no bloquea (vista previa y CI)", () => {
  const dir = exportWith("<p>[correo de privacidad pendiente]</p>");
  try {
    assert.doesNotThrow(() => assertPublicReleaseReady(dir, {}));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("con los datos completos pasa", () => {
  const dir = exportWith("<p>privacidad@example.invalid · Calle 1, CDMX</p>");
  try {
    assert.doesNotThrow(() => assertPublicReleaseReady(dir, { LOYVANTA_PUBLIC_RELEASE: "1" }));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
