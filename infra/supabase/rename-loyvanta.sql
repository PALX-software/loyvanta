-- One-time operational migration for the shared Zeqhora database.
-- Do NOT run against local development databases or as the API runtime.
-- No tables, rows, grants or buckets are recreated or deleted.
DO $loyvanta_rebrand$
DECLARE
  previous_schema oid;
  previous_role oid;
  table_name text;
  expected_tables constant text[] := ARRAY[
    'Admin', 'AssistantRun', 'Coupon', 'Plaza', 'PointsTransaction',
    'Promotion', 'PromotionRedemption', 'Retailer', 'Store', 'User', 'UserCoupon'
  ];
BEGIN
  PERFORM set_config('lock_timeout', '5s', true);
  SELECT oid INTO previous_schema FROM pg_namespace WHERE nspname = 'elevva';
  SELECT oid INTO previous_role FROM pg_roles WHERE rolname = 'elevva_runtime' AND NOT rolcanlogin AND NOT rolbypassrls;
  IF previous_schema IS NULL OR previous_role IS NULL
     OR EXISTS (SELECT 1 FROM pg_namespace WHERE nspname = 'loyvanta')
     OR EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'loyvanta_runtime') THEN
    RAISE EXCEPTION 'Unexpected source or target namespace/role; abort';
  END IF;

  IF EXISTS (
    SELECT 1 FROM pg_auth_members m JOIN pg_roles r ON r.oid = m.member
    WHERE m.roleid = previous_role AND r.rolname != 'postgres'
  ) OR EXISTS (
    SELECT 1 FROM pg_stat_activity WHERE usename LIKE 'elevva%' OR usename LIKE 'loyvanta%'
  ) THEN
    RAISE EXCEPTION 'Runtime role in use; coordinate cutover before renaming';
  END IF;

  IF (SELECT array_agg(c.relname::text ORDER BY c.relname::text)
      FROM pg_class c WHERE c.relnamespace = previous_schema AND c.relkind = 'r' AND c.relrowsecurity)
      IS DISTINCT FROM expected_tables THEN
    RAISE EXCEPTION 'Unexpected source tables or RLS state; abort';
  END IF;
  IF EXISTS (
    SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p', 'v', 'm')
      AND has_table_privilege(previous_role, c.oid, 'SELECT,INSERT,UPDATE,DELETE')
  ) THEN
    RAISE EXCEPTION 'Runtime role has shared public data access; abort';
  END IF;

  ALTER SCHEMA elevva RENAME TO loyvanta;
  ALTER ROLE elevva_runtime RENAME TO loyvanta_runtime;

  FOREACH table_name IN ARRAY expected_tables LOOP
    EXECUTE format('ALTER POLICY elevva_runtime_access ON loyvanta.%I RENAME TO loyvanta_runtime_access', table_name);
  END LOOP;

  IF (SELECT oid FROM pg_namespace WHERE nspname = 'loyvanta') IS DISTINCT FROM previous_schema
     OR (SELECT oid FROM pg_roles WHERE rolname = 'loyvanta_runtime') IS DISTINCT FROM previous_role
     OR EXISTS (
       SELECT 1 FROM pg_class c WHERE c.relnamespace = previous_schema AND c.relkind = 'r'
         AND (NOT c.relrowsecurity OR NOT (
           has_table_privilege(previous_role, c.oid, 'SELECT') AND
           has_table_privilege(previous_role, c.oid, 'INSERT') AND
           has_table_privilege(previous_role, c.oid, 'UPDATE') AND
           has_table_privilege(previous_role, c.oid, 'DELETE')
         ) OR has_table_privilege('anon', c.oid, 'SELECT,INSERT,UPDATE,DELETE')
           OR has_table_privilege('authenticated', c.oid, 'SELECT,INSERT,UPDATE,DELETE'))
     ) THEN
    RAISE EXCEPTION 'Post-cutover identity or permission mismatch; rolling back';
  END IF;
END
$loyvanta_rebrand$;
