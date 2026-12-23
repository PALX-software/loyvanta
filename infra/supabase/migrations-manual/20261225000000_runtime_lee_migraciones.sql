-- Lectura de _prisma_migrations para /ready en el proyecto Supabase dedicado de Loyvanta.
-- Generado con: python3 infra/supabase/dedicated-setup.py --migrations-read
-- Lo ejecuta un operador autorizado (rol postgres), nunca la cuenta del runtime.
-- Concede a loyvanta_runtime solo SELECT (finished_at, migration_name, rolled_back_at)
-- sobre loyvanta._prisma_migrations, con una política FOR SELECT: /ready deja de responder ok
-- si la base no tiene las migraciones de la imagen. Sin escritura ni lectura de checksum o
-- logs. Idempotente. Si algo no cuadra, revierte la transacción.

BEGIN;

SET LOCAL lock_timeout = '5s';

DO $guard$ BEGIN
  IF to_regclass('loyvanta."_prisma_migrations"') IS NULL OR to_regrole('loyvanta_runtime') IS NULL THEN
    RAISE EXCEPTION 'El proyecto no está inicializado con dedicated-setup.py; abortar';
  END IF;
  IF has_column_privilege('loyvanta_runtime', 'loyvanta."_prisma_migrations"', 'migration_name', 'SELECT')
     AND EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'loyvanta' AND tablename = '_prisma_migrations'
                 AND policyname = 'loyvanta_runtime_read_migrations') THEN
    RAISE NOTICE 'La lectura de _prisma_migrations ya estaba aplicada; solo se verifica';
  END IF;
END $guard$;

-- Lectura de _prisma_migrations para /ready (ver MIGRATIONS_READ_COLUMNS en dedicated-setup.py).
GRANT SELECT (finished_at, migration_name, rolled_back_at) ON loyvanta."_prisma_migrations" TO loyvanta_runtime;
DO $readpolicy$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'loyvanta' AND tablename = '_prisma_migrations'
                 AND policyname = 'loyvanta_runtime_read_migrations') THEN
    CREATE POLICY loyvanta_runtime_read_migrations ON loyvanta."_prisma_migrations" FOR SELECT TO loyvanta_runtime USING (true);
  END IF;
END $readpolicy$;

-- Verificación del acceso a _prisma_migrations (después, --verify revisa todo el proyecto).
DO $$
DECLARE
  rt oid := to_regrole('loyvanta_runtime');
BEGIN
  -- _prisma_migrations: el runtime nunca escribe ni tiene permisos de tabla completa; solo
  -- puede leer migration_name, finished_at y rolled_back_at (para /ready) con una política FOR SELECT.
  IF has_any_column_privilege(rt, 'loyvanta."_prisma_migrations"'::regclass, 'INSERT,UPDATE,REFERENCES')
     OR has_table_privilege(rt, 'loyvanta."_prisma_migrations"'::regclass, 'SELECT') OR has_table_privilege(rt, 'loyvanta."_prisma_migrations"'::regclass, 'DELETE')
     OR has_table_privilege(rt, 'loyvanta."_prisma_migrations"'::regclass, 'TRUNCATE') OR has_table_privilege(rt, 'loyvanta."_prisma_migrations"'::regclass, 'TRIGGER') THEN
    RAISE EXCEPTION 'El runtime no debe escribir en _prisma_migrations ni leer la tabla completa'; END IF;
  IF (SELECT coalesce(array_agg(a.attname::text ORDER BY a.attname::text), '{}') FROM pg_attribute a
       WHERE a.attrelid = 'loyvanta."_prisma_migrations"'::regclass AND a.attnum > 0 AND NOT a.attisdropped
         AND has_column_privilege(rt, a.attrelid, a.attnum, 'SELECT')) = ARRAY['finished_at','migration_name','rolled_back_at']::text[] THEN
    IF (SELECT count(*) FROM pg_policies WHERE schemaname = 'loyvanta' AND tablename = '_prisma_migrations') <> 1 OR NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'loyvanta'
         AND tablename = '_prisma_migrations' AND policyname = 'loyvanta_runtime_read_migrations' AND permissive = 'PERMISSIVE'
         AND cmd = 'SELECT' AND roles = ARRAY['loyvanta_runtime']::name[] AND qual = 'true' AND with_check IS NULL) THEN
      RAISE EXCEPTION 'La política de lectura de _prisma_migrations no es la esperada'; END IF;
  ELSE
    RAISE EXCEPTION 'El runtime solo puede leer migration_name, finished_at y rolled_back_at de _prisma_migrations'; END IF;
END $$;

COMMIT;
