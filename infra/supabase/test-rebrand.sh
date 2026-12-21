#!/usr/bin/env bash
# Only the isolated CI fixture database may be touched.
set -euo pipefail
if [[ "${PGHOST:-}" != "127.0.0.1" || "${PGDATABASE:-}" != "loyvanta_rebrand_test" || "${PGUSER:-}" != "postgres" ]]; then
  echo "Refusing to create a rebrand-test fixture outside the local CI database" >&2
  exit 1
fi
psql -X -v ON_ERROR_STOP=1 <<'SQL'
CREATE ROLE anon NOLOGIN;
CREATE ROLE authenticated NOLOGIN;
CREATE ROLE elevva_runtime NOLOGIN;
CREATE SCHEMA elevva;
GRANT USAGE ON SCHEMA elevva TO elevva_runtime;
CREATE TABLE public.zeqhora_fixture (id int primary key);
INSERT INTO public.zeqhora_fixture VALUES (42);
SQL
psql -X -v ON_ERROR_STOP=1 -c 'SET search_path TO elevva' \
  -f server/prisma/migrations/20261110024725_init/migration.sql \
  -f server/prisma/migrations/20261110025254_assistant_runs/migration.sql
psql -X -v ON_ERROR_STOP=1 <<'SQL'
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA elevva TO elevva_runtime;
DO $fixture$
DECLARE t text;
BEGIN
  FOR t IN SELECT tablename FROM pg_tables WHERE schemaname = 'elevva' LOOP
    EXECUTE format('ALTER TABLE elevva.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY elevva_runtime_access ON elevva.%I TO elevva_runtime USING (true) WITH CHECK (true)', t);
  END LOOP;
END
$fixture$;
INSERT INTO elevva."Admin" ("id", "name", "email", "passwordHash") VALUES ('fixture', 'Fixture', 'fixture@example.invalid', 'not-a-real-password');
CREATE TABLE public.rebrand_oids AS
SELECT c.relname, c.oid FROM pg_class c JOIN pg_namespace n ON c.relnamespace = n.oid WHERE n.nspname='elevva' AND c.relkind='r';
SQL
psql -X -v ON_ERROR_STOP=1 -f infra/supabase/rename-loyvanta.sql
psql -X -v ON_ERROR_STOP=1 <<'SQL'
DO $check$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_namespace WHERE nspname='elevva')
     OR (SELECT count(*) FROM public.rebrand_oids r JOIN pg_class c ON r.oid=c.oid AND r.relname=c.relname JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='loyvanta' AND c.relrowsecurity) IS DISTINCT FROM 11::bigint
     OR (SELECT count(*) FROM pg_policies WHERE schemaname='loyvanta' AND policyname='loyvanta_runtime_access' AND roles=ARRAY['loyvanta_runtime'::name]) IS DISTINCT FROM 11::bigint
     OR NOT EXISTS (SELECT 1 FROM loyvanta."Admin" WHERE "id"='fixture')
     OR NOT EXISTS (SELECT 1 FROM public.zeqhora_fixture WHERE id=42)
     OR has_table_privilege('loyvanta_runtime', 'public.zeqhora_fixture', 'SELECT,INSERT,UPDATE,DELETE')
  THEN RAISE EXCEPTION 'Rename invariant failed'; END IF;
END
$check$;
SET ROLE loyvanta_runtime;
SELECT "id" FROM loyvanta."Admin" WHERE "id"='fixture';
RESET ROLE;
SQL
# Replaying the migration must fail safely instead of altering a live target.
if psql -X -v ON_ERROR_STOP=1 -f infra/supabase/rename-loyvanta.sql; then
  echo "Unexpected successful replay of one-time migration" >&2
  exit 1
fi
