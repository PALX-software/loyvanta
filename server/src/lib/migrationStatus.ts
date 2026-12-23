import fs from "fs";
import path from "path";
import { prisma } from "./prisma";

/**
 * Migraciones que trae esta versión de la API frente a las aplicadas en la base.
 *
 * La imagen incluye server/prisma/migrations (ver server/Dockerfile): desde dist/lib y desde
 * src/lib la carpeta queda en ../../prisma/migrations. /ready solo responde ok cuando cada
 * migración de la imagen está registrada en _prisma_migrations como terminada y sin revertir,
 * así una revisión nueva no recibe tráfico (infra/gcp-cloud-run/deploy-api.sh) si la base aún
 * no tiene su esquema. Migraciones de más en la base (aplicadas antes de desplegar) no
 * bloquean: así se publica primero el cambio de esquema compatible y después el código.
 *
 * En el proyecto Supabase dedicado, el runtime solo puede leer las columnas migration_name,
 * finished_at y rolled_back_at de _prisma_migrations (infra/supabase/dedicated-setup.py).
 */
export const DEFAULT_MIGRATIONS_DIR = path.resolve(__dirname, "..", "..", "prisma", "migrations");

let migrationsDir = DEFAULT_MIGRATIONS_DIR;
let cached: string[] | undefined;

/** Solo para pruebas: cambia la carpeta de migraciones y olvida la lista leída. */
export function useMigrationsDir(dir: string = DEFAULT_MIGRATIONS_DIR) {
  migrationsDir = dir;
  cached = undefined;
}

/** Nombres de las migraciones de la imagen (carpetas con migration.sql), ordenados. */
export function bundledMigrations(): string[] {
  if (!cached) {
    cached = fs.readdirSync(migrationsDir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && fs.existsSync(path.join(migrationsDir, entry.name, "migration.sql")))
      .map((entry) => entry.name)
      .sort();
  }
  return cached;
}

/** Migraciones terminadas y no revertidas según la base. */
export async function appliedMigrations(): Promise<Set<string>> {
  const rows = await prisma.$queryRaw<{ migration_name: string }[]>`
    SELECT migration_name FROM "_prisma_migrations" WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL`;
  return new Set(rows.map((row) => row.migration_name));
}

/**
 * Códigos de /ready (públicos: no revelan nombres de migraciones ni detalles de la base).
 * - DATABASE_UNAVAILABLE: no hay conexión o la cuenta no puede leer las tablas de la app.
 * - MIGRATIONS_UNREADABLE: la base negó la lectura de _prisma_migrations (falta el permiso,
 *   SQLSTATE 42501). Cualquier otro error al leerla (conexión, tiempo de espera) cuenta como
 *   DATABASE_UNAVAILABLE, que es pasajero.
 * - MIGRATIONS_PENDING: la base no tiene alguna migración que espera esta imagen.
 * - MIGRATIONS_UNKNOWN: la imagen no trae su lista de migraciones (imagen mal construida).
 */
export type ReadyCode = "DATABASE_UNAVAILABLE" | "MIGRATIONS_UNREADABLE" | "MIGRATIONS_PENDING" | "MIGRATIONS_UNKNOWN";
export type Readiness = { ok: true } | { ok: false; code: ReadyCode };

/** ¿El error es un «permission denied» de PostgreSQL (SQLSTATE 42501)? */
export function isPermissionDenied(err: unknown): boolean {
  const e = err as { code?: unknown; meta?: { code?: unknown } } | null;
  // $queryRaw de Prisma envuelve el error de PostgreSQL en P2010 con meta.code = SQLSTATE.
  return e?.meta?.code === "42501" || e?.code === "42501";
}

export async function checkReadiness(): Promise<Readiness> {
  let expected: string[];
  try {
    expected = bundledMigrations();
  } catch {
    expected = [];
  }
  if (expected.length === 0) return { ok: false, code: "MIGRATIONS_UNKNOWN" };
  try {
    await prisma.user.findFirst({ select: { id: true } });
  } catch {
    return { ok: false, code: "DATABASE_UNAVAILABLE" };
  }
  let applied: Set<string>;
  try {
    applied = await appliedMigrations();
  } catch (err) {
    return { ok: false, code: isPermissionDenied(err) ? "MIGRATIONS_UNREADABLE" : "DATABASE_UNAVAILABLE" };
  }
  return expected.every((name) => applied.has(name)) ? { ok: true } : { ok: false, code: "MIGRATIONS_PENDING" };
}
