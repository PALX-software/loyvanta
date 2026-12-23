// Bloquea la publicación en producción mientras el Aviso de privacidad tenga datos pendientes.
// Es una publicación de producción, y por lo tanto se revisa, por omisión:
// - en Cloudflare Pages (CF_PAGES definida) compilando la rama `master`, o
// - con LOYVANTA_PUBLIC_RELEASE=1 (por ejemplo, en otro proveedor).
// Solo LOYVANTA_ALLOW_PENDING_PRIVACY=1 permite, a propósito, publicar con datos pendientes.
// Pruebas: scripts/public-release.test.mjs.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

export const PLACEHOLDERS = ["[correo de privacidad pendiente]", "[domicilio pendiente]"];

/** Archivos .html, .txt o .js de `dir` (recursivo) que contienen algún marcador pendiente. */
export function findPendingPlaceholders(dir) {
  const found = [];
  const walk = (current) => {
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const path = join(current, entry.name);
      if (entry.isDirectory()) walk(path);
      else if (/\.(html|txt|js|json)$/.test(entry.name)) {
        const text = readFileSync(path, "utf8");
        for (const marker of PLACEHOLDERS) if (text.includes(marker)) found.push(`${path}: ${marker}`);
      }
    }
  };
  walk(dir);
  return found;
}

/** True si el entorno es una publicación de producción. */
export function isProductionRelease(env = process.env) {
  if (env.LOYVANTA_PUBLIC_RELEASE === "1") return true;
  return Boolean(env.CF_PAGES) && env.CF_PAGES_BRANCH === "master";
}

/** Lanza un error si es una publicación de producción y quedan marcadores pendientes. */
export function assertPublicReleaseReady(dir, env = process.env) {
  if (!isProductionRelease(env)) return;
  if (env.LOYVANTA_ALLOW_PENDING_PRIVACY === "1") return;
  const found = findPendingPlaceholders(dir);
  if (found.length > 0) {
    throw new Error(
      `Publicación de producción con datos pendientes en el Aviso de privacidad:\n${found.join("\n")}\n` +
        "Completa app/aviso-de-privacidad/pending.ts antes de publicar (ver DEPLOYMENT.md).",
    );
  }
}
