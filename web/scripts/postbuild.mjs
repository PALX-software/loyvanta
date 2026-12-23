// `npm run build` lo ejecuta al terminar (script `postbuild` de npm). En la exportación
// estática (LOYVANTA_STATIC_EXPORT=1) revisa `out` con la misma regla que
// scripts/verify-static-export.mjs, para que el bloqueo del Aviso de privacidad no dependa
// de que el comando de compilación de Pages incluya ese segundo paso. La revisión solo lee
// archivos: si verify-static-export.mjs la repite, el resultado es el mismo.
// Pruebas: scripts/public-release.test.mjs.
import { fileURLToPath } from "node:url";
import { assertPublicReleaseReady } from "./public-release.mjs";

/** Revisa la exportación solo si el build es estático; devuelve si la revisó. */
export function checkStaticExport(dir = "out", env = process.env) {
  if (env.LOYVANTA_STATIC_EXPORT !== "1") return false;
  assertPublicReleaseReady(dir, env);
  return true;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    checkStaticExport();
  } catch (err) {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  }
}
