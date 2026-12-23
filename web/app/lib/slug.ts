// Sin dependencias, para probarlo con `node --test` (scripts/slug.test.mjs).

/**
 * Propone un identificador a partir del nombre: minúsculas, sin acentos y con guiones. Los
 * guiones de los extremos se quitan después de recortar a 48, para que el corte no deje uno al
 * final.
 */
export function slugFromName(name: string) {
  return name
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .slice(0, 48)
    .replace(/^-+|-+$/g, "");
}
