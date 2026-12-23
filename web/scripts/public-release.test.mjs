import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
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

test("en Cloudflare Pages, la rama master bloquea por omisión aunque no se defina ninguna variable", () => {
  const dir = exportWith("<p>[domicilio pendiente]</p>");
  try {
    assert.throws(() => assertPublicReleaseReady(dir, { CF_PAGES: "1", CF_PAGES_BRANCH: "master" }), /datos pendientes/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("las vistas previas de Pages (otras ramas) y CI sin variables no bloquean", () => {
  const dir = exportWith("<p>[correo de privacidad pendiente]</p>");
  try {
    assert.doesNotThrow(() => assertPublicReleaseReady(dir, {}));
    assert.doesNotThrow(() => assertPublicReleaseReady(dir, { CF_PAGES: "1", CF_PAGES_BRANCH: "claude/rama-de-trabajo" }));
    // Sin CF_PAGES, el nombre de la rama solo no convierte el build en producción.
    assert.doesNotThrow(() => assertPublicReleaseReady(dir, { CF_PAGES_BRANCH: "master" }));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("LOYVANTA_ALLOW_PENDING_PRIVACY=1 es la única forma de publicar a propósito con datos pendientes", () => {
  const dir = exportWith("<p>[correo de privacidad pendiente]</p>");
  try {
    assert.doesNotThrow(() =>
      assertPublicReleaseReady(dir, { CF_PAGES: "1", CF_PAGES_BRANCH: "master", LOYVANTA_ALLOW_PENDING_PRIVACY: "1" }),
    );
    assert.doesNotThrow(() => assertPublicReleaseReady(dir, { LOYVANTA_PUBLIC_RELEASE: "1", LOYVANTA_ALLOW_PENDING_PRIVACY: "1" }));
    // Cualquier otro valor no cuenta.
    assert.throws(
      () => assertPublicReleaseReady(dir, { CF_PAGES: "1", CF_PAGES_BRANCH: "master", LOYVANTA_ALLOW_PENDING_PRIVACY: "true" }),
      /datos pendientes/,
    );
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

test("postbuild revisa la exportación estática aunque Pages no ejecute verify-static-export.mjs", async () => {
  const { checkStaticExport } = await import("./postbuild.mjs");
  const dir = exportWith("<p>[domicilio pendiente]</p>");
  try {
    const production = { CF_PAGES: "1", CF_PAGES_BRANCH: "master" };
    assert.throws(() => checkStaticExport(dir, { ...production, LOYVANTA_STATIC_EXPORT: "1" }), /datos pendientes/);
    // Sin exportación estática no hay `out` que revisar.
    assert.equal(checkStaticExport(dir, production), false);
    // Vistas previas y CI sin variables de producción compilan con los marcadores.
    assert.equal(checkStaticExport(dir, { LOYVANTA_STATIC_EXPORT: "1" }), true);
    // Repetir la revisión (postbuild y luego verify-static-export.mjs) da el mismo resultado.
    assert.throws(() => checkStaticExport(dir, { ...production, LOYVANTA_STATIC_EXPORT: "1" }), /datos pendientes/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("npm run build ejecuta postbuild.mjs al terminar", () => {
  const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
  assert.equal(pkg.scripts.postbuild, "node scripts/postbuild.mjs");
});

test("el script postbuild sale con error en una publicación de producción con datos pendientes", () => {
  const root = mkdtempSync(join(tmpdir(), "loyvanta-postbuild-"));
  mkdirSync(join(root, "out"));
  writeFileSync(join(root, "out", "index.html"), "<p>[correo de privacidad pendiente]</p>");
  const script = fileURLToPath(new URL("./postbuild.mjs", import.meta.url));
  const run = (env) =>
    spawnSync(process.execPath, [script], { cwd: root, env: { PATH: process.env.PATH, ...env }, encoding: "utf8" });
  try {
    const blocked = run({ LOYVANTA_STATIC_EXPORT: "1", LOYVANTA_PUBLIC_RELEASE: "1" });
    assert.equal(blocked.status, 1);
    assert.match(blocked.stderr, /datos pendientes/);
    assert.equal(run({ LOYVANTA_PUBLIC_RELEASE: "1" }).status, 0);
    assert.equal(run({ LOYVANTA_STATIC_EXPORT: "1" }).status, 0);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
