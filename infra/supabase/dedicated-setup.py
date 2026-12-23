"""Genera el SQL de inicialización de un proyecto Supabase dedicado para Loyvanta.

Uso (desde la raíz del repo):
    python3 infra/supabase/dedicated-setup.py > /ruta/segura/setup.sql

Lo ejecuta un operador autorizado (rol postgres) una sola vez, en un proyecto
vacío y exclusivo de Loyvanta. Nunca en el proyecto compartido de Zeqhora.
Crea el esquema privado `loyvanta`, aplica las migraciones de Prisma
registrándolas en `_prisma_migrations`, crea el rol de grupo NOLOGIN
`loyvanta_runtime` con permisos mínimos y RLS, y verifica todo antes de
confirmar; si algo no cuadra, revierte la transacción completa.
"""
import hashlib, os, sys
mig = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "server", "prisma", "migrations")
mode = "fresh"
names = sorted(d for d in os.listdir(mig) if os.path.isdir(os.path.join(mig, d)))
full = ['Admin','AssistantRun','Coupon','Plaza','PointsTransaction','Promotion','PromotionRedemption','Retailer','Store','User','UserCoupon']
limited = {'FraudAlert': 'SELECT, INSERT, UPDATE', 'FraudAlertEvent': 'SELECT, INSERT'}
app = full + list(limited)
p = ["BEGIN;", "SET LOCAL lock_timeout = '5s';"]
if mode == "supabase-fix":
    expected = sorted(app + ['_prisma_migrations'])
    arr = "ARRAY[" + ",".join(f"'{t}'" for t in expected) + "]"
    p.append(f'''-- Retira las tablas vacías creadas por error en public (sin filas; se verifica antes).
DO $$
DECLARE t text; n bigint;
BEGIN
  IF (SELECT array_agg(tablename::text ORDER BY tablename::text) FROM pg_tables WHERE schemaname = 'public') IS DISTINCT FROM {arr}::text[] THEN
    RAISE EXCEPTION 'public no contiene exactamente las tablas esperadas; abortar';
  END IF;
  FOREACH t IN ARRAY {arr} LOOP
    EXECUTE format('SELECT count(*) FROM public.%I', t) INTO n;
    IF n > 0 AND t <> '_prisma_migrations' THEN RAISE EXCEPTION 'La tabla % tiene filas; abortar', t; END IF;
  END LOOP;
  FOREACH t IN ARRAY {arr} LOOP
    EXECUTE format('DROP TABLE public.%I CASCADE', t);
  END LOOP;
END $$;''')
p.append('''DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_namespace WHERE nspname = 'loyvanta') OR EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'loyvanta_runtime') THEN
    RAISE EXCEPTION 'El esquema o el rol loyvanta ya existen; abortar';
  END IF;
END $$;
CREATE SCHEMA loyvanta;
REVOKE ALL ON SCHEMA loyvanta FROM PUBLIC;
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
);''')
for name in names:
    raw = open(os.path.join(mig, name, "migration.sql"), "rb").read()
    p.append(f"-- {name}\n" + raw.decode())
    p.append(f"""INSERT INTO "_prisma_migrations" (id, checksum, finished_at, migration_name, started_at, applied_steps_count) VALUES (gen_random_uuid()::text, '{hashlib.sha256(raw).hexdigest()}', now(), '{name}', now(), 1);""")
p.append("-- Rol de grupo del runtime (NOLOGIN): la cuenta de conexión de la API se crea aparte y solo hereda este rol.")
p.append("CREATE ROLE loyvanta_runtime NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;")
p.append("GRANT USAGE ON SCHEMA loyvanta TO loyvanta_runtime;")
for t in app:
    priv = limited.get(t, "SELECT, INSERT, UPDATE, DELETE")
    p.append(f'GRANT {priv} ON loyvanta."{t}" TO loyvanta_runtime;')
for t in app + ['_prisma_migrations']:
    p.append(f'ALTER TABLE loyvanta."{t}" ENABLE ROW LEVEL SECURITY;')
for t in app:
    p.append(f'CREATE POLICY loyvanta_runtime_access ON loyvanta."{t}" FOR ALL TO loyvanta_runtime USING (true) WITH CHECK (true);')
p.append('''DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON ALL TABLES IN SCHEMA loyvanta FROM anon, authenticated;
    REVOKE ALL ON SCHEMA loyvanta FROM anon, authenticated;
    ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM anon, authenticated;
    ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON SEQUENCES FROM anon, authenticated;
    ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON FUNCTIONS FROM anon, authenticated;
  END IF;
END $$;''')
p.append('''-- Verificación: aborta y revierte todo si algo no quedó como se espera.
DO $$
DECLARE r oid := (SELECT oid FROM pg_roles WHERE rolname = 'loyvanta_runtime');
BEGIN
  IF EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
             WHERE n.nspname = 'loyvanta' AND c.relkind = 'r' AND NOT c.relrowsecurity)
     OR has_table_privilege(r, 'loyvanta."_prisma_migrations"', 'SELECT,INSERT,UPDATE,DELETE')
     OR has_table_privilege(r, 'loyvanta."FraudAlert"', 'DELETE')
     OR has_table_privilege(r, 'loyvanta."FraudAlertEvent"', 'UPDATE,DELETE')
     OR NOT has_table_privilege(r, 'loyvanta."User"', 'SELECT,INSERT,UPDATE,DELETE')
     OR EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
                WHERE n.nspname = 'public' AND c.relkind IN ('r','v','m') AND has_table_privilege(r, c.oid, 'SELECT,INSERT,UPDATE,DELETE'))
     OR (EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') AND EXISTS (
          SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
          WHERE n.nspname = 'loyvanta' AND c.relkind = 'r'
            AND (has_table_privilege('anon', c.oid, 'SELECT,INSERT,UPDATE,DELETE') OR has_table_privilege('authenticated', c.oid, 'SELECT,INSERT,UPDATE,DELETE'))))
  THEN RAISE EXCEPTION 'Verificación de permisos fallida; revirtiendo';
  END IF;
END $$;''')
p.append("COMMIT;")
sys.stdout.write("\n\n".join(p) + "\n")
