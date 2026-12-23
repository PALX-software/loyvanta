import fs from "fs";
import os from "os";
import path from "path";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetReadyCache } from "../src/app";
import { bundledMigrations, DEFAULT_MIGRATIONS_DIR, isPermissionDenied, useMigrationsDir } from "../src/lib/migrationStatus";
import { prisma } from "../src/lib/prisma";
import { api } from "./helpers";

// Migración que la base de pruebas no tiene: simula una imagen más nueva que el esquema.
const FUTURE = "29991231000000_migracion_futura";
const NO_ACCESS_ROLE = "loyvanta_ready_sin_permiso";
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "loyvanta-migraciones-"));

function migrationsDirWith(extra: string[]) {
  const dir = fs.mkdtempSync(path.join(tmp, "dir-"));
  for (const name of [...fs.readdirSync(DEFAULT_MIGRATIONS_DIR), ...extra]) {
    if (!fs.statSync(path.join(DEFAULT_MIGRATIONS_DIR, name), { throwIfNoEntry: false })?.isFile()) {
      fs.mkdirSync(path.join(dir, name));
      fs.writeFileSync(path.join(dir, name, "migration.sql"), "-- prueba\n");
    }
  }
  return dir;
}

async function deleteFutureRows() {
  await prisma.$executeRaw`DELETE FROM "_prisma_migrations" WHERE migration_name = ${FUTURE}`;
}

describe("/ready exige las migraciones de la imagen", () => {
  beforeEach(() => {
    resetReadyCache();
    useMigrationsDir();
  });
  afterEach(async () => {
    vi.restoreAllMocks();
    useMigrationsDir();
    resetReadyCache();
    await deleteFutureRows();
  });
  afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }));

  it("la lista de la imagen son las carpetas de server/prisma/migrations", () => {
    const names = bundledMigrations();
    expect(names).toContain("20261110024725_init");
    expect(names).toContain("20261224120000_multitenant");
    expect(names).not.toContain("migration_lock.toml");
    expect([...names].sort()).toEqual(names);
  });

  it("con todas las migraciones aplicadas responde ok", async () => {
    const res = await api().get("/ready");
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ok: true });
  });

  it("si falta una migración responde 503 con un código y sin nombres", async () => {
    useMigrationsDir(migrationsDirWith([FUTURE]));
    const res = await api().get("/ready");
    expect(res.status).toBe(503);
    expect(res.body).toEqual({ ok: false, code: "MIGRATIONS_PENDING" });
    expect(res.text).not.toContain("migracion_futura");
    expect(res.text).not.toContain("20261224120000");
  });

  it("una migración sin terminar o revertida no cuenta como aplicada", async () => {
    useMigrationsDir(migrationsDirWith([FUTURE]));
    const insert = (finished: boolean, rolledBack: boolean) => prisma.$executeRaw`
      INSERT INTO "_prisma_migrations" (id, checksum, migration_name, started_at, finished_at, rolled_back_at, applied_steps_count)
      VALUES (gen_random_uuid()::text, ${"0".repeat(64)}, ${FUTURE}, now(),
              CASE WHEN ${finished} THEN now() END, CASE WHEN ${rolledBack} THEN now() END, 1)`;

    await insert(false, false);
    expect((await api().get("/ready")).body).toEqual({ ok: false, code: "MIGRATIONS_PENDING" });

    await deleteFutureRows();
    await insert(true, true);
    resetReadyCache();
    expect((await api().get("/ready")).body).toEqual({ ok: false, code: "MIGRATIONS_PENDING" });

    await insert(true, false);
    resetReadyCache();
    const res = await api().get("/ready");
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ok: true });
  });

  it("migraciones de más en la base no bloquean (esquema publicado antes que el código)", async () => {
    const dir = migrationsDirWith([]);
    fs.rmSync(path.join(dir, "20261224120000_multitenant"), { recursive: true });
    useMigrationsDir(dir);
    expect((await api().get("/ready")).body).toEqual({ ok: true });
  });

  it("si la base niega la lectura de _prisma_migrations (42501) responde MIGRATIONS_UNREADABLE", async () => {
    // Error real de Prisma: la misma consulta con un rol sin permiso sobre la tabla.
    await prisma.$executeRawUnsafe(`DROP ROLE IF EXISTS ${NO_ACCESS_ROLE}`);
    await prisma.$executeRawUnsafe(`CREATE ROLE ${NO_ACCESS_ROLE} NOLOGIN`);
    let denied: unknown;
    try {
      await prisma.$transaction(async (tx) => {
        await tx.$executeRawUnsafe(`SET LOCAL ROLE ${NO_ACCESS_ROLE}`);
        await tx.$queryRaw`SELECT migration_name FROM "_prisma_migrations" WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL`;
      });
    } catch (err) {
      denied = err;
    } finally {
      await prisma.$executeRawUnsafe(`DROP ROLE IF EXISTS ${NO_ACCESS_ROLE}`);
    }
    expect(isPermissionDenied(denied)).toBe(true);

    vi.spyOn(prisma, "$queryRaw").mockRejectedValueOnce(denied);
    const res = await api().get("/ready");
    expect(res.status).toBe(503);
    expect(res.body).toEqual({ ok: false, code: "MIGRATIONS_UNREADABLE" });
    expect(res.text).not.toContain("permission");
    expect(res.text).not.toContain("_prisma_migrations");
  });

  it("un error pasajero al leer _prisma_migrations es DATABASE_UNAVAILABLE, no falta de permiso", async () => {
    vi.spyOn(prisma, "$queryRaw").mockRejectedValueOnce(new Error("Timed out fetching a new connection from the connection pool"));
    const res = await api().get("/ready");
    expect(res.status).toBe(503);
    expect(res.body).toEqual({ ok: false, code: "DATABASE_UNAVAILABLE" });
    expect(isPermissionDenied(new Error("permission denied"))).toBe(false);
  });

  it("sin la carpeta de migraciones en la imagen no responde ok", async () => {
    useMigrationsDir(path.join(tmp, "no-existe"));
    expect((await api().get("/ready")).body).toEqual({ ok: false, code: "MIGRATIONS_UNKNOWN" });
    resetReadyCache();
    useMigrationsDir(fs.mkdtempSync(path.join(tmp, "vacia-")));
    expect((await api().get("/ready")).body).toEqual({ ok: false, code: "MIGRATIONS_UNKNOWN" });
  });
});
