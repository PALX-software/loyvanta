#!/usr/bin/env bash
# Comprueba dedicated-setup.py y los archivos de infra/supabase/migrations-manual/ en una
# base local desechable: cada archivo coincide con lo que genera el script, se aplica sobre
# un proyecto inicializado hasta la migración anterior, es idempotente y deja el mismo
# esquema que una inicialización desde cero. Solo puede tocar la base local de CI.
set -euo pipefail
if [[ "${PGHOST:-}" != "127.0.0.1" || "${PGDATABASE:-}" != "loyvanta_rebrand_test" || "${PGUSER:-}" != "postgres" ]]; then
  echo "Refusing to run the dedicated-setup test outside the local CI database" >&2
  exit 1
fi
cd "$(dirname "$0")/../.."
GEN=infra/supabase/dedicated-setup.py
WORK=$(mktemp -d)
psql_q() { psql -X -q -v ON_ERROR_STOP=1 "$@"; }
cleanup() {
  rm -rf "$WORK"
  psql -X -q -c 'DROP DATABASE IF EXISTS loyvanta_setup_test' -c 'DROP ROLE IF EXISTS loyvanta_api' \
    -c 'DROP ROLE IF EXISTS loyvanta_runtime' >/dev/null 2>&1 || true
}
trap cleanup EXIT

reset_cluster() {
  psql_q -c 'DROP DATABASE IF EXISTS loyvanta_setup_test' >/dev/null
  psql_q -c 'DROP ROLE IF EXISTS loyvanta_api' -c 'DROP ROLE IF EXISTS loyvanta_runtime' >/dev/null
  psql_q -c 'CREATE DATABASE loyvanta_setup_test' >/dev/null
}
# Descripción canónica del esquema desde el catálogo (sin pg_dump, cuya versión puede no
# coincidir con la del servidor de CI): columnas, restricciones, índices, RLS, políticas y ACL.
dump_schema() {
  psql -X -At -v ON_ERROR_STOP=1 -d loyvanta_setup_test <<'SQL'
SELECT 'col ' || table_name || '.' || column_name || ' ' || data_type || coalesce('(' || character_maximum_length || ')', '')
       || ' ' || is_nullable || ' ' || coalesce(column_default, '')
FROM information_schema.columns WHERE table_schema = 'loyvanta' ORDER BY 1;
SELECT 'con ' || conrelid::regclass || ' ' || conname || ' ' || pg_get_constraintdef(oid)
FROM pg_constraint WHERE connamespace = 'loyvanta'::regnamespace ORDER BY 1;
SELECT 'idx ' || indexdef FROM pg_indexes WHERE schemaname = 'loyvanta' ORDER BY 1;
SELECT 'rel ' || c.relname || ' ' || c.relkind::text || ' rls=' || c.relrowsecurity::text || ' acl=' || coalesce(c.relacl::text, '')
FROM pg_class c WHERE c.relnamespace = 'loyvanta'::regnamespace ORDER BY 1;
SELECT 'pol ' || tablename || ' ' || policyname || ' ' || permissive || ' ' || cmd || ' ' || roles::text || ' ' || qual || ' ' || with_check
FROM pg_policies WHERE schemaname = 'loyvanta' ORDER BY 1;
SELECT 'mig ' || migration_name || ' ' || checksum FROM loyvanta."_prisma_migrations" ORDER BY 1;
SELECT 'trg ' || tgrelid::regclass || ' ' || tgname || ' ' || pg_get_triggerdef(oid)
FROM pg_trigger WHERE NOT tgisinternal AND tgrelid IN (SELECT oid FROM pg_class WHERE relnamespace = 'loyvanta'::regnamespace) ORDER BY 1;
SELECT 'fn ' || n.nspname || '.' || p.proname || ' ' || md5(p.prosrc) || ' secdef=' || p.prosecdef::text || ' acl=' || coalesce(p.proacl::text, '')
FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname LIKE 'loyvanta%' ORDER BY 1;
SQL
}

# Proyecto nuevo con todas las migraciones: debe pasar su propia verificación y --verify.
reset_cluster
python3 "$GEN" | psql_q -d loyvanta_setup_test
python3 "$GEN" --verify | psql_q -d loyvanta_setup_test
echo "ok: inicialización completa y --verify"

mapfile -t MIGRATIONS < <(ls -1 server/prisma/migrations | grep -E '^[0-9]{14}_[a-z0-9_]+$' | sort)
shopt -s nullglob
for file in infra/supabase/migrations-manual/*.sql; do
  ts=$(basename "$file" | cut -c1-14)
  target=""; previous=""
  for i in "${!MIGRATIONS[@]}"; do
    if [[ "${MIGRATIONS[$i]}" == "${ts}_"* ]]; then target=${MIGRATIONS[$i]}; previous=${MIGRATIONS[$((i - 1))]}; fi
  done
  [[ -n "$target" && -n "$previous" ]] || { echo "No hay migración de Prisma para $file" >&2; exit 1; }

  python3 "$GEN" --incremental "$target" | diff -u "$file" - \
    || { echo "$file no coincide con dedicated-setup.py --incremental $target" >&2; exit 1; }

  reset_cluster
  python3 "$GEN" --until "$previous" | psql_q -d loyvanta_setup_test
  psql_q -d loyvanta_setup_test -f "$file"
  # Segunda ejecución: no debe cambiar nada ni fallar.
  # (Se guarda la salida antes de buscar: con pipefail, grep -q cortaría psql con SIGPIPE.)
  second=$(psql_q -d loyvanta_setup_test -f "$file" 2>&1) || { echo "$file falla al repetirse" >&2; exit 1; }
  grep -q "ya estaba aplicada" <<<"$second" || { echo "$file no es idempotente" >&2; exit 1; }
  [[ $(psql -X -At -d loyvanta_setup_test -c "SELECT count(*) FROM loyvanta._prisma_migrations WHERE migration_name = '$target'") == 1 ]]
  dump_schema > "$WORK/incremental.sql"

  # Solo cuenta como aplicada si terminó, no se revirtió y el checksum coincide; con un
  # registro distinto debe abortar sin tocar nada.
  expect_abort() {
    psql_q -d loyvanta_setup_test -c "UPDATE loyvanta._prisma_migrations SET $1 WHERE migration_name = '$target'" >/dev/null
    if psql_q -d loyvanta_setup_test -f "$file" >/dev/null 2>&1; then
      echo "$file aceptó un registro inválido ($1)" >&2; exit 1
    fi
  }
  checksum=$(psql -X -At -d loyvanta_setup_test -c "SELECT checksum FROM loyvanta._prisma_migrations WHERE migration_name = '$target'")
  expect_abort "checksum = repeat('0', 64)"
  expect_abort "checksum = '$checksum', finished_at = NULL"
  expect_abort "finished_at = now(), rolled_back_at = now()"

  reset_cluster
  python3 "$GEN" --until "$target" | psql_q -d loyvanta_setup_test
  dump_schema > "$WORK/fresh.sql"
  diff -u "$WORK/fresh.sql" "$WORK/incremental.sql" \
    || { echo "$file deja un esquema distinto al de una inicialización desde cero" >&2; exit 1; }
  echo "ok: $file"
done

# El runtime solo inserta en Lead: sin lectura, actualización ni borrado.
reset_cluster
python3 "$GEN" | psql_q -d loyvanta_setup_test
psql_q -d loyvanta_setup_test <<'SQL'
SET ROLE loyvanta_runtime;
INSERT INTO loyvanta."Lead" ("id", "name", "company", "city", "email", "role", "privacyAcceptedAt", "ipHash")
VALUES ('fixture', 'Prueba', 'Plaza', 'CDMX', 'prueba@example.invalid', 'OTHER', now(), repeat('0', 64));
DO $check$ BEGIN
  BEGIN
    PERFORM 1 FROM loyvanta."Lead";
    RAISE EXCEPTION 'El runtime pudo leer Lead';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    DELETE FROM loyvanta."Lead";
    RAISE EXCEPTION 'El runtime pudo borrar Lead';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END $check$;
RESET ROLE;
SQL
echo "ok: el runtime solo inserta en Lead"

# El runtime solo inserta en SuperAdminAuditLog: la bitácora no se lee, cambia ni borra.
psql_q -d loyvanta_setup_test <<'SQL'
INSERT INTO loyvanta."SuperAdmin" ("id", "name", "email", "passwordHash") VALUES ('sa', 'Operador', 'op@example.invalid', 'x');
SET ROLE loyvanta_runtime;
INSERT INTO loyvanta."SuperAdminAuditLog" ("id", "superAdminId", "action", "ipHash") VALUES ('log', 'sa', 'PLAZA_CREATE', repeat('0', 64));
DO $check$ BEGIN
  BEGIN
    PERFORM 1 FROM loyvanta."SuperAdminAuditLog";
    RAISE EXCEPTION 'El runtime pudo leer SuperAdminAuditLog';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    UPDATE loyvanta."SuperAdminAuditLog" SET "action" = 'X';
    RAISE EXCEPTION 'El runtime pudo cambiar SuperAdminAuditLog';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    DELETE FROM loyvanta."SuperAdminAuditLog";
    RAISE EXCEPTION 'El runtime pudo borrar SuperAdminAuditLog';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  -- Superadministradores: solo por CLI con la conexión de operador; el runtime lee y actualiza.
  BEGIN
    INSERT INTO loyvanta."SuperAdmin" ("id", "name", "email", "passwordHash") VALUES ('sa2', 'Intruso', 'x@example.invalid', 'x');
    RAISE EXCEPTION 'El runtime pudo crear un SuperAdmin';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    DELETE FROM loyvanta."SuperAdmin";
    RAISE EXCEPTION 'El runtime pudo borrar un SuperAdmin';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  PERFORM 1 FROM loyvanta."SuperAdmin" WHERE "id" = 'sa';
  UPDATE loyvanta."SuperAdmin" SET "totpLastStep" = 1 WHERE "id" = 'sa';
END $check$;
RESET ROLE;
SQL
echo "ok: el runtime solo inserta en SuperAdminAuditLog y no crea ni borra SuperAdmin"

# Guarda de SuperAdmin: el runtime hace los pasos legítimos (configurar y confirmar TOTP, cambiar
# la contraseña temporal, avanzar totpLastStep), pero no cambia la identidad, no quita ni cambia
# un segundo factor activo y no vuelve a exigir cambio de contraseña. El operador sí puede.
psql_q -d loyvanta_setup_test <<'SQL'
INSERT INTO loyvanta."SuperAdmin" ("id", "name", "email", "passwordHash", "mustChangePassword")
VALUES ('sa3', 'Operadora', 'op3@example.invalid', 'temporal', true);
SET ROLE loyvanta_runtime;
UPDATE loyvanta."SuperAdmin" SET "totpSecret" = 'v1:a:b:c', "totpLastStep" = NULL WHERE "id" = 'sa3';
UPDATE loyvanta."SuperAdmin" SET "totpSecret" = 'v1:d:e:f', "totpLastStep" = NULL WHERE "id" = 'sa3';
UPDATE loyvanta."SuperAdmin" SET "totpLastStep" = 10 WHERE "id" = 'sa3';
UPDATE loyvanta."SuperAdmin" SET "totpEnabledAt" = now(), "passwordHash" = 'definitiva', "mustChangePassword" = false,
  "passwordChangedAt" = now() WHERE "id" = 'sa3';
UPDATE loyvanta."SuperAdmin" SET "totpLastStep" = 11, "totpEnabledAt" = "totpEnabledAt" WHERE "id" = 'sa3';
DO $check$
DECLARE
  change text;
BEGIN
  FOREACH change IN ARRAY ARRAY[
    '"email" = ''otro@example.invalid''', '"name" = ''Otra''', '"id" = ''sa4''', '"createdAt" = now() - interval ''1 day''',
    '"totpEnabledAt" = NULL', '"totpEnabledAt" = now() + interval ''1 day''', '"totpSecret" = ''v1:x:y:z''',
    '"totpSecret" = NULL', '"mustChangePassword" = true'] LOOP
    BEGIN
      EXECUTE format('UPDATE loyvanta."SuperAdmin" SET %s WHERE "id" = ''sa3''', change);
      RAISE EXCEPTION 'El runtime pudo hacer: %', change;
    EXCEPTION WHEN insufficient_privilege THEN NULL;
    END;
  END LOOP;
END $check$;
RESET ROLE;
DO $check$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM loyvanta."SuperAdmin" WHERE "id" = 'sa3' AND "email" = 'op3@example.invalid'
                 AND "totpSecret" = 'v1:d:e:f' AND "totpEnabledAt" IS NOT NULL AND NOT "mustChangePassword"
                 AND "totpLastStep" = 11) THEN
    RAISE EXCEPTION 'La guarda cambió el resultado de los pasos legítimos';
  END IF;
END $check$;
-- El operador (dueño de la tabla) restablece el segundo factor.
UPDATE loyvanta."SuperAdmin" SET "totpSecret" = NULL, "totpEnabledAt" = NULL, "totpLastStep" = NULL,
  "mustChangePassword" = true, "passwordChangedAt" = now() WHERE "id" = 'sa3';
SQL
echo "ok: la guarda de SuperAdmin limita al runtime y no al operador"

# Multitenant con datos: la migración manual asigna todo a «plaza-principal» (ACTIVE).
MT=infra/supabase/migrations-manual/20261224120000_multitenant.sql
reset_cluster
python3 "$GEN" --until 20261223150000_provider_subscriptions | psql_q -d loyvanta_setup_test
psql_q -d loyvanta_setup_test <<'SQL'
INSERT INTO loyvanta."Admin" ("id", "name", "email", "passwordHash") VALUES ('ad', 'Admin', 'admin@example.invalid', 'x');
INSERT INTO loyvanta."Store" ("id", "name", "category") VALUES ('st', 'Tienda', 'Moda');
INSERT INTO loyvanta."User" ("id", "email", "passwordHash", "name", "memberCode", "validUntil")
VALUES ('us', 'socio@example.invalid', 'x', 'Socio', 'EV-0000-AAA', now());
INSERT INTO loyvanta."PointsTransaction" ("id", "userId", "amount", "type", "description", "storeId")
VALUES ('tx', 'us', 10, 'EARN', 'Compra', 'st');
SQL
psql_q -d loyvanta_setup_test -f "$MT"
[[ $(psql -X -At -d loyvanta_setup_test -c "SELECT string_agg(\"plazaId\", ',' ORDER BY 1) FROM (SELECT \"plazaId\" FROM loyvanta.\"Admin\" UNION ALL SELECT \"plazaId\" FROM loyvanta.\"Store\" UNION ALL SELECT \"plazaId\" FROM loyvanta.\"User\" UNION ALL SELECT \"plazaId\" FROM loyvanta.\"PointsTransaction\") t") == "plaza_principal,plaza_principal,plaza_principal,plaza_principal" ]] \
  || { echo "$MT no asignó los datos a la plaza por omisión" >&2; exit 1; }
[[ $(psql -X -At -d loyvanta_setup_test -c "SELECT slug || ' ' || status FROM loyvanta.\"Plaza\"") == "plaza-principal ACTIVE" ]] \
  || { echo "$MT no creó la plaza por omisión" >&2; exit 1; }
echo "ok: $MT con datos existentes"

# La verificación detecta una guarda de SuperAdmin alterada, desactivada o accesible al runtime.
expect_verify_fails() {
  reset_cluster
  python3 "$GEN" | psql_q -d loyvanta_setup_test >/dev/null
  psql_q -d loyvanta_setup_test -c "$1" >/dev/null
  if python3 "$GEN" --verify | psql_q -d loyvanta_setup_test >/dev/null 2>&1; then
    echo "--verify aceptó una guarda alterada: $1" >&2; exit 1
  fi
}
expect_verify_fails 'CREATE OR REPLACE FUNCTION loyvanta_guard.superadmin_update_guard() RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog AS $f$ BEGIN RETURN NEW; END $f$'
expect_verify_fails 'ALTER TABLE loyvanta."SuperAdmin" DISABLE TRIGGER loyvanta_superadmin_guard'
expect_verify_fails 'DROP TRIGGER loyvanta_superadmin_guard ON loyvanta."SuperAdmin"'
expect_verify_fails 'GRANT USAGE ON SCHEMA loyvanta_guard TO loyvanta_runtime'
expect_verify_fails 'GRANT EXECUTE ON FUNCTION loyvanta_guard.superadmin_update_guard() TO loyvanta_runtime'
echo "ok: --verify rechaza una guarda de SuperAdmin alterada"
