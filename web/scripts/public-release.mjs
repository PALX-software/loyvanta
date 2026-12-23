// Bloquea la publicación en producción mientras el Aviso de privacidad tenga datos pendientes.
// Se activa con LOYVANTA_PUBLIC_RELEASE=1 (variable del entorno de producción de Cloudflare
// Pages, que se define solo cuando el responsable confirme el correo y el domicilio).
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

/** Lanza un error si es una publicación de producción y quedan marcadores pendientes. */
export function assertPublicReleaseReady(dir, env = process.env) {
  if (env.LOYVANTA_PUBLIC_RELEASE !== "1") return;
  const found = findPendingPlaceholders(dir);
  if (found.length > 0) {
    throw new Error(
      `LOYVANTA_PUBLIC_RELEASE=1 pero el Aviso de privacidad tiene datos pendientes:\n${found.join("\n")}\n` +
        "Completa app/aviso-de-privacidad/pending.ts antes de publicar.",
    );
  }
}
