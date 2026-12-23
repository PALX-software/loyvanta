"""Genera el SQL de inicialización de un proyecto Supabase dedicado para Loyvanta.

Uso (desde la raíz del repo):
    python3 infra/supabase/dedicated-setup.py > /ruta/segura/setup.sql   # proyecto nuevo y vacío
    python3 infra/supabase/dedicated-setup.py --verify                   # solo la verificación

Lo ejecuta un operador autorizado (rol postgres) una sola vez, en un proyecto
vacío y exclusivo de Loyvanta. Nunca en el proyecto compartido de Zeqhora.
Crea el esquema privado `loyvanta`, aplica las migraciones de Prisma
registrándolas en `_prisma_migrations`, crea el rol de grupo NOLOGIN
`loyvanta_runtime` con permisos mínimos y RLS, y la cuenta `loyvanta_api`
SIN contraseña (la asigna el titular con infra/supabase/scram-password.py).
Verifica todo antes de confirmar; si algo no cuadra, revierte la transacción.
"""
import hashlib
import os
import re
import sys

MIGRATIONS = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "server", "prisma", "migrations")
NAME_RE = re.compile(r"^\d{14}_[a-z0-9_]+$")
CRUD = ("SELECT", "INSERT", "UPDATE", "DELETE")
OTHER = ("TRUNCATE", "REFERENCES", "TRIGGER")
# Permisos del runtime por tabla. Cualquier tabla nueva de la app debe agregarse aquí.
GRANTS = {t: CRUD for t in (
    "Admin", "AssistantRun", "Coupon", "Plaza", "PointsTransaction", "Promotion",
    "PromotionRedemption", "Retailer", "Store", "User", "UserCoupon")}
GRANTS["FraudAlert"] = ("SELECT", "INSERT", "UPDATE")
GRANTS["FraudAlertEvent"] = ("SELECT", "INSERT")


def migrations():
    names = sorted(d for d in os.listdir(MIGRATIONS) if os.path.isdir(os.path.join(MIGRATIONS, d)))
    for name in names:
        if not NAME_RE.match(name):
            raise SystemExit(f"Nombre de migración inesperado: {name!r}")
        raw = open(os.path.join(MIGRATIONS, name, "migration.sql"), "rb").read()
        yield name, raw


def verify_block():
    checks = []
    for table, privs in GRANTS.items():
        for priv in CRUD + OTHER:
            expected = "true" if priv in privs else "false"
            checks.append(f"""  IF has_table_privilege('loyvanta_runtime', 'loyvanta."{table}"', '{priv}') IS DISTINCT FROM {expected} THEN
    RAISE EXCEPTION 'Permiso % inesperado en {table}', '{priv}'; END IF;""")
    tables = ",".join(f"'{t}'" for t in sorted(list(GRANTS) + ["_prisma_migrations"]))
    return f"""-- Verificación: aborta y revierte todo si algo no quedó como se espera.
DO $$
DECLARE pub text;
BEGIN
{chr(10).join(checks)}
  IF (SELECT array_agg(c.relname::text ORDER BY c.relname::text) FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'loyvanta' AND c.relkind = 'r') IS DISTINCT FROM ARRAY[{tables}]::text[] THEN
    RAISE EXCEPTION 'El esquema loyvanta no contiene exactamente las tablas esperadas'; END IF;
  IF EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
             WHERE n.nspname = 'loyvanta' AND c.relkind = 'r' AND NOT c.relrowsecurity) THEN
    RAISE EXCEPTION 'Hay tablas sin RLS'; END IF;
  IF (SELECT count(*) FROM pg_policies WHERE schemaname = 'loyvanta' AND policyname = 'loyvanta_runtime_access'
      AND roles = ARRAY['loyvanta_runtime']::name[]) <> {len(GRANTS)}
     OR (SELECT count(*) FROM pg_policies WHERE schemaname = 'loyvanta') <> {len(GRANTS)} THEN
    RAISE EXCEPTION 'Las políticas RLS no son las esperadas'; END IF;
  IF has_table_privilege('loyvanta_runtime', 'loyvanta."_prisma_migrations"', 'SELECT')
     OR has_table_privilege('loyvanta_runtime', 'loyvanta."_prisma_migrations"', 'INSERT')
     OR has_table_privilege('loyvanta_runtime', 'loyvanta."_prisma_migrations"', 'UPDATE')
     OR has_table_privilege('loyvanta_runtime', 'loyvanta."_prisma_migrations"', 'DELETE') THEN
    RAISE EXCEPTION 'El runtime no debe acceder a _prisma_migrations'; END IF;
  IF has_schema_privilege('loyvanta_runtime', 'loyvanta', 'CREATE') OR NOT has_schema_privilege('loyvanta_runtime', 'loyvanta', 'USAGE')
     OR has_schema_privilege('loyvanta_runtime', 'public', 'CREATE') THEN
    RAISE EXCEPTION 'Permisos de esquema inesperados para el runtime'; END IF;
  IF EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
             WHERE n.nspname = 'public' AND c.relkind IN ('r','v','m','p') AND (
               has_table_privilege('loyvanta_runtime', c.oid, 'SELECT') OR has_table_privilege('loyvanta_runtime', c.oid, 'INSERT')
               OR has_table_privilege('loyvanta_runtime', c.oid, 'UPDATE') OR has_table_privilege('loyvanta_runtime', c.oid, 'DELETE'))) THEN
    RAISE EXCEPTION 'El runtime tiene acceso a tablas de public'; END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'loyvanta_runtime' AND (rolcanlogin OR rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb)) THEN
    RAISE EXCEPTION 'loyvanta_runtime debe ser NOLOGIN y sin atributos elevados'; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'loyvanta_api' AND rolcanlogin AND NOT rolsuper AND NOT rolbypassrls
                 AND NOT rolcreaterole AND NOT rolcreatedb AND rolconnlimit BETWEEN 1 AND 10)
     OR NOT pg_has_role('loyvanta_api', 'loyvanta_runtime', 'USAGE')
     OR (SELECT count(*) FROM pg_auth_members m WHERE m.member = 'loyvanta_api'::regrole) <> 1 THEN
    RAISE EXCEPTION 'loyvanta_api debe ser un login limitado que solo hereda loyvanta_runtime'; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_db_role_setting s WHERE s.setrole = 'loyvanta_api'::regrole AND s.setdatabase = 0
                 AND 'search_path=loyvanta' = ANY (s.setconfig)) THEN
    RAISE EXCEPTION 'loyvanta_api debe tener search_path=loyvanta'; END IF;
  FOREACH pub IN ARRAY ARRAY['PUBLIC', 'anon', 'authenticated'] LOOP
    IF (pub = 'PUBLIC' OR EXISTS (SELECT 1 FROM pg_roles WHERE rolname = pub)) AND EXISTS (
         SELECT 1 FROM pg_namespace n, aclexplode(coalesce(n.nspacl, acldefault('n', n.nspowner))) a
         WHERE n.nspname = 'loyvanta' AND a.grantee = CASE WHEN pub = 'PUBLIC' THEN 0 ELSE pub::regrole::oid END) THEN
      RAISE EXCEPTION 'El rol % tiene permisos en el esquema loyvanta', pub; END IF;
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
             WHERE n.nspname = 'loyvanta' AND p.prosecdef) THEN
    RAISE EXCEPTION 'No se esperan funciones SECURITY DEFINER en loyvanta'; END IF;
END $$;"""


def setup_sql():
    p = ["BEGIN;", "SET LOCAL lock_timeout = '5s';", """DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_namespace WHERE nspname = 'loyvanta')
     OR EXISTS (SELECT 1 FROM pg_roles WHERE rolname IN ('loyvanta_runtime', 'loyvanta_api')) THEN
    RAISE EXCEPTION 'El esquema o los roles de loyvanta ya existen; abortar';
  END IF;
END $$;
CREATE SCHEMA loyvanta;
REVOKE ALL ON SCHEMA loyvanta FROM PUBLIC;
ALTER DEFAULT PRIVILEGES IN SCHEMA loyvanta REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;
SET LOCAL search_path TO loyvanta;
CREATE TABLE "_prisma_migrations" (
  "id" VARCHAR(36) PRIMARY KEY NOT NULL,
  "checksum" VARCHAR(64) NOT NULL,
  "finished_at" TIMESTAMPTZ,
  "migration_name" VARCHAR(255) NOT NULL,
  "logs" TEXT,
  "rolled_back_at" TIMESTAMPTZ,
  "started_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "applied_steps_count" INTEGER NOT NULL DEFAULT 0
);"""]
    for name, raw in migrations():
        p.append(f"-- {name}\n" + raw.decode())
        p.append(f"""INSERT INTO "_prisma_migrations" (id, checksum, finished_at, migration_name, started_at, applied_steps_count) """
                 f"""VALUES (gen_random_uuid()::text, '{hashlib.sha256(raw).hexdigest()}', now(), '{name}', now(), 1);""")
    p.append("-- Rol de grupo del runtime (NOLOGIN) y cuenta de conexión de la API (sin contraseña: la asigna el titular).")
    p.append("CREATE ROLE loyvanta_runtime NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;")
    p.append("CREATE ROLE loyvanta_api LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS CONNECTION LIMIT 5 IN ROLE loyvanta_runtime;")
    p.append("ALTER ROLE loyvanta_api SET search_path = loyvanta;")
    p.append("ALTER ROLE loyvanta_api SET statement_timeout = '15s';")
    p.append("GRANT USAGE ON SCHEMA loyvanta TO loyvanta_runtime;")
    for table, privs in GRANTS.items():
        p.append(f'GRANT {", ".join(privs)} ON loyvanta."{table}" TO loyvanta_runtime;')
    for table in list(GRANTS) + ["_prisma_migrations"]:
        p.append(f'ALTER TABLE loyvanta."{table}" ENABLE ROW LEVEL SECURITY;')
    for table in GRANTS:
        p.append(f'CREATE POLICY loyvanta_runtime_access ON loyvanta."{table}" FOR ALL TO loyvanta_runtime USING (true) WITH CHECK (true);')
    p.append("""DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON ALL TABLES IN SCHEMA loyvanta FROM anon, authenticated;
    REVOKE ALL ON SCHEMA loyvanta FROM anon, authenticated;
    ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM anon, authenticated;
    ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON SEQUENCES FROM anon, authenticated;
    ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON FUNCTIONS FROM anon, authenticated;
  END IF;
END $$;""")
    p.append(verify_block())
    p.append("COMMIT;")
    return "\n\n".join(p) + "\n"


if __name__ == "__main__":
    if sys.argv[1:] == ["--verify"]:
        sys.stdout.write("BEGIN;\n\n" + verify_block() + "\n\nROLLBACK;\n")
    elif sys.argv[1:]:
        raise SystemExit("Uso: dedicated-setup.py [--verify]")
    else:
        sys.stdout.write(setup_sql())
