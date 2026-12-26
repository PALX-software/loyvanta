"""Genera el SQL de inicialización de un proyecto Supabase dedicado para Loyvanta.

Uso (desde la raíz del repo):
    python3 infra/supabase/dedicated-setup.py > /ruta/segura/setup.sql   # proyecto nuevo y vacío
    python3 infra/supabase/dedicated-setup.py --verify                   # solo la verificación
    python3 infra/supabase/dedicated-setup.py --incremental NOMBRE       # una migración nueva sobre un proyecto ya inicializado
    python3 infra/supabase/dedicated-setup.py --until NOMBRE             # (pruebas) proyecto nuevo solo hasta esa migración
    python3 infra/supabase/dedicated-setup.py --migrations-read          # permiso de lectura de _prisma_migrations (proyecto ya inicializado)

El modo --incremental genera el archivo de infra/supabase/migrations-manual/ para el
proyecto ya inicializado: aplica la migración de Prisma en el esquema loyvanta, la
registra en _prisma_migrations con el mismo checksum, concede los permisos de GRANTS a
las tablas que crea, habilita RLS y su política, y termina con la misma verificación.
Es idempotente: si la migración ya está registrada y la tabla existe, no cambia nada.

Lo ejecuta un operador autorizado (rol postgres) una sola vez, en un proyecto
vacío y exclusivo de Loyvanta. Nunca en el proyecto compartido de Zeqhora.
Crea el esquema privado `loyvanta`, aplica las migraciones de Prisma
registrándolas en `_prisma_migrations`, crea el rol de grupo NOLOGIN
`loyvanta_runtime` con permisos mínimos y RLS (en `_prisma_migrations`, solo lectura de
migration_name, finished_at y rolled_back_at para /ready), y la cuenta `loyvanta_api`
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
    "Admin", "AssistantRun", "CampaignInvitation", "Coupon", "Plaza", "PlazaCampaign", "PointsTransaction", "Promotion",
    "PromotionRedemption", "Retailer", "Store", "User", "UserCoupon")}
GRANTS["FraudAlert"] = ("SELECT", "INSERT", "UPDATE")
GRANTS["FraudAlertEvent"] = ("SELECT", "INSERT")
# Formulario público de contacto: la API solo inserta (createMany, sin RETURNING) y nunca lee.
GRANTS["Lead"] = ("INSERT",)
# Suscripciones Elite: nunca se borran (se cierran con status CANCELED).
GRANTS["Subscription"] = ("SELECT", "INSERT", "UPDATE")
GRANTS["BusinessSubscription"] = ("SELECT", "INSERT", "UPDATE")
GRANTS["BusinessTaxProfile"] = ("SELECT", "INSERT", "UPDATE")
GRANTS["BusinessPayment"] = ("SELECT", "INSERT", "UPDATE")
GRANTS["CouponCode"] = ("SELECT", "INSERT", "UPDATE")
GRANTS["BusinessRenewalNotice"] = ("SELECT", "INSERT", "UPDATE")
# Superadministradores de plataforma: se crean solo por CLI con la conexión de operador (el
# runtime no puede insertar) y nunca se borran. El runtime lee la cuenta y actualiza TOTP,
# contraseña y último paso TOTP (el verificador no admite permisos por columna).
GRANTS["SuperAdmin"] = ("SELECT", "UPDATE")
# Bitácora del superadministrador: la API solo inserta (createMany, sin RETURNING) y nunca lee,
# cambia ni borra; se consulta directamente en la base.
GRANTS["SuperAdminAuditLog"] = ("INSERT",)

# Guarda de SuperAdmin: el runtime solo tiene UPDATE a nivel de tabla (el verificador no admite
# permisos por columna), así que un disparador BEFORE UPDATE limita qué puede cambiar cualquier
# rol que no sea el dueño de la tabla (el operador) ni superusuario: no toca la identidad
# (id, email, name, createdAt), no cambia el segundo factor una vez activo (totpEnabledAt y
# totpSecret; uno marcado activo pero sin secreto no sirve y se puede volver a configurar) y no
# vuelve a exigir cambio de contraseña. Los flujos de la API (configurar TOTP,
# confirmar, cambiar la contraseña temporal, totpLastStep) no se ven afectados. La función vive
# en el esquema loyvanta_guard, sin permisos para el runtime (un disparador no requiere EXECUTE
# al dispararse), y el verificador comprueba su código exacto.
GUARD_SCHEMA = "loyvanta_guard"
GUARD_FUNCTION = "superadmin_update_guard"
GUARD_TRIGGER = "loyvanta_superadmin_guard"
GUARD_BODY = """
BEGIN
  IF current_user = (SELECT pg_get_userbyid(c.relowner) FROM pg_class c WHERE c.oid = TG_RELID)
     OR coalesce((SELECT r.rolsuper FROM pg_roles r WHERE r.rolname = current_user), false) THEN
    RETURN NEW;
  END IF;
  IF NEW."id" IS DISTINCT FROM OLD."id" OR NEW."email" IS DISTINCT FROM OLD."email"
     OR NEW."name" IS DISTINCT FROM OLD."name" OR NEW."createdAt" IS DISTINCT FROM OLD."createdAt" THEN
    RAISE EXCEPTION 'La API no puede cambiar la identidad de un superadministrador'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF OLD."totpEnabledAt" IS NOT NULL AND OLD."totpSecret" IS NOT NULL
     AND (NEW."totpEnabledAt" IS DISTINCT FROM OLD."totpEnabledAt" OR NEW."totpSecret" IS DISTINCT FROM OLD."totpSecret") THEN
    RAISE EXCEPTION 'La API no puede quitar ni cambiar un segundo factor activo'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NOT OLD."mustChangePassword" AND NEW."mustChangePassword" THEN
    RAISE EXCEPTION 'La API no puede volver a exigir el cambio de contraseña de un superadministrador'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END
"""

# /ready de la API compara las migraciones de la imagen con _prisma_migrations (ver
# server/src/lib/migrationStatus.ts) para que una revisión nueva no reciba tráfico si la base
# no tiene su esquema. El runtime solo puede LEER estas tres columnas (no checksum ni logs, que
# pueden traer el texto de un error), mediante una política FOR SELECT; nunca escribe. Un
# proyecto inicializado antes de este permiso no lo tiene: la verificación acepta ese estado
# (sin ningún acceso) o exactamente este, y se agrega con --migrations-read.
MIGRATIONS_READ_COLUMNS = ("finished_at", "migration_name", "rolled_back_at")
MIGRATIONS_READ_POLICY = "loyvanta_runtime_read_migrations"
MIGRATIONS_READ_FILE = "20261225000000_runtime_lee_migraciones.sql"


def migrations_read_sql():
    """Concede la lectura de _prisma_migrations al runtime; idempotente."""
    cols = ", ".join(MIGRATIONS_READ_COLUMNS)
    return f"""-- Lectura de _prisma_migrations para /ready (ver MIGRATIONS_READ_COLUMNS en dedicated-setup.py).
GRANT SELECT ({cols}) ON loyvanta."_prisma_migrations" TO loyvanta_runtime;
DO $readpolicy$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'loyvanta' AND tablename = '_prisma_migrations'
                 AND policyname = '{MIGRATIONS_READ_POLICY}') THEN
    CREATE POLICY {MIGRATIONS_READ_POLICY} ON loyvanta."_prisma_migrations" FOR SELECT TO loyvanta_runtime USING (true);
  END IF;
END $readpolicy$;"""


def migrations_read_checks(required):
    """Comprueba el acceso del runtime a _prisma_migrations (rt es el oid de loyvanta_runtime).

    required=False acepta dos estados: ninguno (proyectos anteriores) o exactamente la lectura
    de MIGRATIONS_READ_COLUMNS con su política. required=True solo acepta el segundo.
    """
    mig = "'loyvanta.\"_prisma_migrations\"'::regclass"
    cols = ",".join(f"'{c}'" for c in MIGRATIONS_READ_COLUMNS)
    readable = f"""(SELECT coalesce(array_agg(a.attname::text ORDER BY a.attname::text), '{{}}') FROM pg_attribute a
       WHERE a.attrelid = {mig} AND a.attnum > 0 AND NOT a.attisdropped
         AND has_column_privilege(rt, a.attrelid, a.attnum, 'SELECT'))"""
    policies = "(SELECT count(*) FROM pg_policies WHERE schemaname = 'loyvanta' AND tablename = '_prisma_migrations')"
    none_state = "" if required else f"""
  ELSIF {readable} = '{{}}'::text[] THEN
    IF {policies} <> 0 THEN
      RAISE EXCEPTION 'Hay políticas en _prisma_migrations sin el permiso de lectura del runtime'; END IF;"""
    return f"""  -- _prisma_migrations: el runtime nunca escribe ni tiene permisos de tabla completa; solo
  -- puede leer migration_name, finished_at y rolled_back_at (para /ready) con una política FOR SELECT.
  IF has_any_column_privilege(rt, {mig}, 'INSERT,UPDATE,REFERENCES')
     OR has_table_privilege(rt, {mig}, 'SELECT') OR has_table_privilege(rt, {mig}, 'DELETE')
     OR has_table_privilege(rt, {mig}, 'TRUNCATE') OR has_table_privilege(rt, {mig}, 'TRIGGER') THEN
    RAISE EXCEPTION 'El runtime no debe escribir en _prisma_migrations ni leer la tabla completa'; END IF;
  IF {readable} = ARRAY[{cols}]::text[] THEN
    IF {policies} <> 1 OR NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'loyvanta'
         AND tablename = '_prisma_migrations' AND policyname = '{MIGRATIONS_READ_POLICY}' AND permissive = 'PERMISSIVE'
         AND cmd = 'SELECT' AND roles = ARRAY['loyvanta_runtime']::name[] AND qual = 'true' AND with_check IS NULL) THEN
      RAISE EXCEPTION 'La política de lectura de _prisma_migrations no es la esperada'; END IF;{none_state}
  ELSE
    RAISE EXCEPTION 'El runtime solo puede leer migration_name, finished_at y rolled_back_at de _prisma_migrations'; END IF;"""


def guard_sql():
    """Crea (o reemplaza) la guarda de SuperAdmin; idempotente."""
    return f"""-- Guarda de SuperAdmin (ver GUARD_BODY en dedicated-setup.py).
CREATE SCHEMA IF NOT EXISTS {GUARD_SCHEMA};
REVOKE ALL ON SCHEMA {GUARD_SCHEMA} FROM PUBLIC;
CREATE OR REPLACE FUNCTION {GUARD_SCHEMA}.{GUARD_FUNCTION}() RETURNS trigger
  LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog
  AS $guardfn${GUARD_BODY}$guardfn$;
REVOKE ALL ON FUNCTION {GUARD_SCHEMA}.{GUARD_FUNCTION}() FROM PUBLIC;
DROP TRIGGER IF EXISTS {GUARD_TRIGGER} ON loyvanta."SuperAdmin";
CREATE TRIGGER {GUARD_TRIGGER} BEFORE UPDATE ON loyvanta."SuperAdmin"
  FOR EACH ROW EXECUTE FUNCTION {GUARD_SCHEMA}.{GUARD_FUNCTION}();"""


def guard_checks(present):
    """Verificación de la guarda (con su código exacto) cuando existe SuperAdmin."""
    if not present:
        return None
    md5 = hashlib.md5(GUARD_BODY.encode()).hexdigest()
    return f"""  -- Guarda de SuperAdmin: un solo disparador en loyvanta, con la función esperada.
  IF to_regnamespace('{GUARD_SCHEMA}') IS NULL THEN
    RAISE EXCEPTION 'Falta el esquema {GUARD_SCHEMA}'; END IF;
  IF EXISTS (SELECT 1 FROM pg_namespace n, aclexplode(coalesce(n.nspacl, acldefault('n', n.nspowner))) a
             WHERE n.nspname = '{GUARD_SCHEMA}' AND a.grantee <> n.nspowner) THEN
    RAISE EXCEPTION 'El esquema {GUARD_SCHEMA} solo debe ser accesible para su dueño'; END IF;
  IF EXISTS (SELECT 1 FROM pg_class c WHERE c.relnamespace = '{GUARD_SCHEMA}'::regnamespace)
     OR (SELECT count(*) FROM pg_proc p WHERE p.pronamespace = '{GUARD_SCHEMA}'::regnamespace) <> 1
     OR NOT EXISTS (SELECT 1 FROM pg_proc p WHERE p.pronamespace = '{GUARD_SCHEMA}'::regnamespace
                    AND p.proname = '{GUARD_FUNCTION}' AND NOT p.prosecdef AND md5(p.prosrc) = '{md5}'
                    AND p.proconfig = ARRAY['search_path=pg_catalog']
                    AND NOT has_function_privilege(rt, p.oid, 'EXECUTE')) THEN
    RAISE EXCEPTION 'La función de la guarda de SuperAdmin no es la esperada'; END IF;
  IF (SELECT count(*) FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid
      WHERE c.relnamespace = 'loyvanta'::regnamespace AND NOT t.tgisinternal) <> 1
     OR NOT EXISTS (SELECT 1 FROM pg_trigger t
                    WHERE t.tgrelid = 'loyvanta."SuperAdmin"'::regclass AND t.tgname = '{GUARD_TRIGGER}'
                      AND t.tgenabled = 'O' AND t.tgtype = 19
                      AND t.tgfoid = '{GUARD_SCHEMA}.{GUARD_FUNCTION}()'::regprocedure) THEN
    RAISE EXCEPTION 'El disparador de la guarda de SuperAdmin no es el esperado'; END IF;"""


def migrations(until=None):
    names = sorted(d for d in os.listdir(MIGRATIONS) if os.path.isdir(os.path.join(MIGRATIONS, d)))
    if until is not None:
        if until not in names:
            raise SystemExit(f"Migración desconocida: {until!r}")
        names = names[:names.index(until) + 1]
    for name in names:
        if not NAME_RE.match(name):
            raise SystemExit(f"Nombre de migración inesperado: {name!r}")
        raw = open(os.path.join(MIGRATIONS, name, "migration.sql"), "rb").read()
        yield name, raw


def verify_block(tables=None, migrations_read_required=False):
    """Comprueba el estado esperado con las tablas dadas (por omisión, todas las de GRANTS)."""
    want = {t: GRANTS[t] for t in (tables if tables is not None else GRANTS)}
    checks = []
    for table, privs in want.items():
        for priv in CRUD + OTHER:
            expected = "true" if priv in privs else "false"
            checks.append(f"""  IF has_table_privilege('loyvanta_runtime', 'loyvanta."{table}"', '{priv}') IS DISTINCT FROM {expected} THEN
    RAISE EXCEPTION 'Permiso % inesperado en {table}', '{priv}'; END IF;""")
    guard = guard_checks("SuperAdmin" in want)
    if guard:
        checks.append(guard)
    checks.append(migrations_read_checks(migrations_read_required))
    tables = ",".join(f"'{t}'" for t in sorted(list(want) + ["_prisma_migrations"]))
    return f"""-- Verificación: aborta y revierte todo si algo no quedó como se espera.
DO $$
DECLARE
  rt oid := to_regrole('loyvanta_runtime');
  api oid := to_regrole('loyvanta_api');
  pub text;
BEGIN
  IF rt IS NULL OR api IS NULL THEN RAISE EXCEPTION 'Faltan los roles loyvanta_runtime o loyvanta_api'; END IF;
{chr(10).join(checks)}
  -- Solo las tablas esperadas (más sus índices): sin vistas, secuencias ni funciones.
  IF (SELECT array_agg(c.relname::text ORDER BY c.relname::text) FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'loyvanta' AND c.relkind = 'r') IS DISTINCT FROM ARRAY[{tables}]::text[] THEN
    RAISE EXCEPTION 'El esquema loyvanta no contiene exactamente las tablas esperadas'; END IF;
  IF EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
             WHERE n.nspname = 'loyvanta' AND c.relkind NOT IN ('r', 'i')) THEN
    RAISE EXCEPTION 'Hay objetos inesperados (vistas, secuencias, etc.) en loyvanta'; END IF;
  IF EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'loyvanta') THEN
    RAISE EXCEPTION 'No se esperan funciones en loyvanta'; END IF;
  IF EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
             WHERE n.nspname = 'loyvanta' AND c.relkind = 'r' AND NOT c.relrowsecurity) THEN
    RAISE EXCEPTION 'Hay tablas sin RLS'; END IF;
  -- Las ACL de tablas y columnas solo pueden nombrar al dueño y a loyvanta_runtime.
  IF EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace,
                    aclexplode(coalesce(c.relacl, acldefault('r', c.relowner))) a
             WHERE n.nspname = 'loyvanta' AND a.grantee NOT IN (c.relowner, rt)) THEN
    RAISE EXCEPTION 'Hay permisos de tabla para roles no autorizados en loyvanta'; END IF;
  -- Permisos por columna: solo la lectura de _prisma_migrations por el runtime (ver MIGRATIONS_READ_COLUMNS).
  IF EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace JOIN pg_attribute att ON att.attrelid = c.oid
             WHERE n.nspname = 'loyvanta' AND att.attacl IS NOT NULL
               AND (c.relname <> '_prisma_migrations' OR att.attname::text NOT IN ({",".join(f"'{c}'" for c in MIGRATIONS_READ_COLUMNS)})
                    OR EXISTS (SELECT 1 FROM aclexplode(att.attacl) a
                               WHERE a.grantee <> rt OR a.privilege_type <> 'SELECT' OR a.is_grantable))) THEN
    RAISE EXCEPTION 'No se esperan permisos por columna en loyvanta (salvo la lectura de _prisma_migrations)'; END IF;
  -- Políticas: exactamente una por tabla de la app, permisiva, FOR ALL, solo para el runtime, sin condiciones
  -- (las de _prisma_migrations se comprueban arriba).
  IF (SELECT count(*) FROM pg_policies WHERE schemaname = 'loyvanta' AND tablename <> '_prisma_migrations') <> {len(want)}
     OR EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'loyvanta' AND tablename <> '_prisma_migrations' AND (
          policyname <> 'loyvanta_runtime_access' OR permissive <> 'PERMISSIVE' OR cmd <> 'ALL'
          OR roles <> ARRAY['loyvanta_runtime']::name[] OR qual <> 'true' OR with_check <> 'true')) THEN
    RAISE EXCEPTION 'Las políticas RLS no son las esperadas'; END IF;
  -- Esquema: el runtime usa loyvanta sin crear objetos; PUBLIC, anon y authenticated no tienen nada en él.
  IF has_schema_privilege(rt, 'loyvanta', 'CREATE') OR NOT has_schema_privilege(rt, 'loyvanta', 'USAGE')
     OR has_schema_privilege(rt, 'public', 'CREATE') THEN
    RAISE EXCEPTION 'Permisos de esquema inesperados para el runtime'; END IF;
  FOREACH pub IN ARRAY ARRAY['PUBLIC', 'anon', 'authenticated'] LOOP
    IF (pub = 'PUBLIC' OR to_regrole(pub) IS NOT NULL) AND EXISTS (
         SELECT 1 FROM pg_namespace n, aclexplode(coalesce(n.nspacl, acldefault('n', n.nspowner))) a
         WHERE n.nspname = 'loyvanta' AND a.grantee = CASE WHEN pub = 'PUBLIC' THEN 0::oid ELSE to_regrole(pub)::oid END) THEN
      RAISE EXCEPTION 'El rol % tiene permisos en el esquema loyvanta', pub; END IF;
  END LOOP;
  -- Ninguna tabla fuera de loyvanta (salvo el catálogo del sistema) es accesible para el runtime.
  IF EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
             WHERE n.nspname NOT IN ('loyvanta', 'pg_catalog', 'information_schema') AND n.nspname NOT LIKE 'pg\\_%'
               AND c.relkind IN ('r', 'v', 'm', 'p', 'f')
               AND has_schema_privilege(rt, n.oid, 'USAGE')
               AND (has_any_column_privilege(rt, c.oid, 'SELECT,INSERT,UPDATE,REFERENCES')
                    OR has_table_privilege(rt, c.oid, 'DELETE') OR has_table_privilege(rt, c.oid, 'TRUNCATE'))) THEN
    RAISE EXCEPTION 'El runtime tiene acceso a tablas fuera de loyvanta'; END IF;
  -- Ninguna función SECURITY DEFINER fuera del catálogo es ejecutable por el runtime.
  IF EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
             WHERE p.prosecdef AND n.nspname NOT IN ('pg_catalog', 'information_schema')
               AND has_schema_privilege(rt, n.oid, 'USAGE') AND has_function_privilege(rt, p.oid, 'EXECUTE')) THEN
    RAISE EXCEPTION 'El runtime puede ejecutar funciones SECURITY DEFINER'; END IF;
  -- Roles: runtime NOLOGIN sin atributos; api login limitado que solo hereda runtime.
  IF EXISTS (SELECT 1 FROM pg_roles WHERE oid = rt AND (rolcanlogin OR rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb OR rolreplication)) THEN
    RAISE EXCEPTION 'loyvanta_runtime debe ser NOLOGIN y sin atributos elevados'; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE oid = api AND rolcanlogin AND NOT rolsuper AND NOT rolbypassrls
                 AND NOT rolcreaterole AND NOT rolcreatedb AND NOT rolreplication AND rolconnlimit BETWEEN 1 AND 10) THEN
    RAISE EXCEPTION 'loyvanta_api debe ser un login limitado y sin atributos elevados'; END IF;
  IF EXISTS (SELECT 1 FROM pg_auth_members m WHERE m.member = rt) THEN
    RAISE EXCEPTION 'loyvanta_runtime no debe pertenecer a otros roles'; END IF;
  IF EXISTS (SELECT 1 FROM pg_auth_members m WHERE m.roleid = rt AND NOT (
               m.member = api OR (m.member = to_regrole('postgres') AND m.admin_option AND NOT m.inherit_option AND NOT m.set_option))) THEN
    RAISE EXCEPTION 'loyvanta_runtime solo puede concederse a loyvanta_api'; END IF;
  IF (SELECT array_agg(m.roleid) FROM pg_auth_members m WHERE m.member = api) IS DISTINCT FROM ARRAY[rt]
     OR NOT pg_has_role(api, rt, 'USAGE') THEN
    RAISE EXCEPTION 'loyvanta_api debe heredar solo loyvanta_runtime'; END IF;
  IF EXISTS (SELECT 1 FROM pg_auth_members m WHERE m.roleid = api AND NOT (
               m.member = to_regrole('postgres') AND m.admin_option AND NOT m.inherit_option AND NOT m.set_option)) THEN
    RAISE EXCEPTION 'loyvanta_api no debe concederse a otros roles'; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_db_role_setting s WHERE s.setrole = api AND s.setdatabase = 0
                 AND 'search_path=loyvanta' = ANY (s.setconfig))
     OR EXISTS (SELECT 1 FROM pg_db_role_setting s WHERE s.setrole = api AND s.setdatabase <> 0) THEN
    RAISE EXCEPTION 'loyvanta_api debe tener search_path=loyvanta y ningún ajuste por base'; END IF;
  -- Las funciones que cree postgres no se conceden a PUBLIC por defecto.
  IF to_regrole('postgres') IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM pg_default_acl d WHERE d.defaclrole = to_regrole('postgres') AND d.defaclnamespace = 0 AND d.defaclobjtype = 'f'
         AND NOT EXISTS (SELECT 1 FROM aclexplode(d.defaclacl) a WHERE a.grantee = 0)) THEN
    RAISE EXCEPTION 'Falta revocar EXECUTE por defecto a PUBLIC en funciones de postgres'; END IF;
END $$;"""


def setup_sql(until=None):
    p = ["BEGIN;", "SET LOCAL lock_timeout = '5s';", """DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_namespace WHERE nspname = 'loyvanta')
     OR EXISTS (SELECT 1 FROM pg_roles WHERE rolname IN ('loyvanta_runtime', 'loyvanta_api')) THEN
    RAISE EXCEPTION 'El esquema o los roles de loyvanta ya existen; abortar';
  END IF;
END $$;
CREATE SCHEMA loyvanta;
REVOKE ALL ON SCHEMA loyvanta FROM PUBLIC;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;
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
    applied = list(migrations(until))
    for name, raw in applied:
        p.append(f"-- {name}\n" + raw.decode())
        p.append(f"""INSERT INTO "_prisma_migrations" (id, checksum, finished_at, migration_name, started_at, applied_steps_count) """
                 f"""VALUES (gen_random_uuid()::text, '{hashlib.sha256(raw).hexdigest()}', now(), '{name}', now(), 1);""")
    p.append("-- Rol de grupo del runtime (NOLOGIN) y cuenta de conexión de la API (sin contraseña: la asigna el titular).")
    p.append("CREATE ROLE loyvanta_runtime NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;")
    p.append("CREATE ROLE loyvanta_api LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS CONNECTION LIMIT 5 IN ROLE loyvanta_runtime;")
    p.append("ALTER ROLE loyvanta_api SET search_path = loyvanta;")
    p.append("ALTER ROLE loyvanta_api SET statement_timeout = '15s';")
    p.append("GRANT USAGE ON SCHEMA loyvanta TO loyvanta_runtime;")
    tables = applied_tables(applied)
    if until is None and sorted(tables) != sorted(GRANTS):
        raise SystemExit("GRANTS no coincide con las tablas que crean las migraciones")
    unknown = sorted(set(tables) - set(GRANTS))
    if unknown:
        raise SystemExit(f"Tablas sin entrada en GRANTS: {unknown}")
    tables = [t for t in GRANTS if t in tables]  # mismo orden que GRANTS
    for table in tables:
        p.append(f'GRANT {", ".join(GRANTS[table])} ON loyvanta."{table}" TO loyvanta_runtime;')
    for table in tables + ["_prisma_migrations"]:
        p.append(f'ALTER TABLE loyvanta."{table}" ENABLE ROW LEVEL SECURITY;')
    for table in tables:
        p.append(f'CREATE POLICY loyvanta_runtime_access ON loyvanta."{table}" FOR ALL TO loyvanta_runtime USING (true) WITH CHECK (true);')
    p.append(migrations_read_sql())
    if "SuperAdmin" in tables:
        p.append(guard_sql())
    p.append("""DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON ALL TABLES IN SCHEMA loyvanta FROM anon, authenticated;
    REVOKE ALL ON SCHEMA loyvanta FROM anon, authenticated;
    ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM anon, authenticated;
    ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON SEQUENCES FROM anon, authenticated;
    ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON FUNCTIONS FROM anon, authenticated;
  END IF;
END $$;""")
    p.append(verify_block(tables, migrations_read_required=True))
    p.append("COMMIT;")
    return "\n\n".join(p) + "\n"


def migrations_read_file_sql():
    """Archivo de migrations-manual/ que agrega la lectura de _prisma_migrations a un proyecto ya
    inicializado. No depende de qué migraciones de Prisma tenga aplicadas."""
    cols = ", ".join(MIGRATIONS_READ_COLUMNS)
    p = [f"""-- Lectura de _prisma_migrations para /ready en el proyecto Supabase dedicado de Loyvanta.
-- Generado con: python3 infra/supabase/dedicated-setup.py --migrations-read
-- Lo ejecuta un operador autorizado (rol postgres), nunca la cuenta del runtime.
-- Concede a loyvanta_runtime solo SELECT ({cols})
-- sobre loyvanta._prisma_migrations, con una política FOR SELECT: /ready deja de responder ok
-- si la base no tiene las migraciones de la imagen. Sin escritura ni lectura de checksum o
-- logs. Idempotente. Si algo no cuadra, revierte la transacción.""",
         "BEGIN;", "SET LOCAL lock_timeout = '5s';",
         """DO $guard$ BEGIN
  IF to_regclass('loyvanta."_prisma_migrations"') IS NULL OR to_regrole('loyvanta_runtime') IS NULL THEN
    RAISE EXCEPTION 'El proyecto no está inicializado con dedicated-setup.py; abortar';
  END IF;
  IF has_column_privilege('loyvanta_runtime', 'loyvanta."_prisma_migrations"', 'migration_name', 'SELECT')
     AND EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'loyvanta' AND tablename = '_prisma_migrations'
                 AND policyname = '""" + MIGRATIONS_READ_POLICY + """') THEN
    RAISE NOTICE 'La lectura de _prisma_migrations ya estaba aplicada; solo se verifica';
  END IF;
END $guard$;""",
         migrations_read_sql(),
         f"""-- Verificación del acceso a _prisma_migrations (después, --verify revisa todo el proyecto).
DO $$
DECLARE
  rt oid := to_regrole('loyvanta_runtime');
BEGIN
{migrations_read_checks(True)}
END $$;""",
         "COMMIT;"]
    return "\n\n".join(p) + "\n"


CREATE_TABLE_RE = re.compile(rb'^CREATE TABLE "([A-Za-z0-9_]+)"', re.M)


def created_tables(raw):
    return [m.decode() for m in CREATE_TABLE_RE.findall(raw)]


def incremental_sql(name):
    applied = list(migrations(name))
    if applied[-1][0] != name:
        raise SystemExit(f"Migración desconocida: {name!r}")
    raw = applied[-1][1]
    previous = [n for n, _ in applied[:-1]]
    tables = created_tables(raw)
    unknown = sorted(set(tables) - set(GRANTS))
    if unknown:
        raise SystemExit(f"Tablas sin entrada en GRANTS: {unknown}")
    body = raw.decode()
    if "$migration$" in body:
        raise SystemExit("La migración contiene el delimitador $migration$")
    checksum = hashlib.sha256(raw).hexdigest()
    all_exist = " AND ".join(f"to_regclass('loyvanta.\"{t}\"') IS NOT NULL" for t in tables)
    none_exist = " AND ".join(f"to_regclass('loyvanta.\"{t}\"') IS NULL" for t in tables)
    if not tables:
        # Solo cambia tablas que ya existen: manda el registro. Repetirla sin él fallaría al
        # agregar columnas que ya están, y la transacción se revierte.
        all_exist = none_exist = "true"
    prev = ",".join(f"'{n}'" for n in previous)
    p = [f"""-- Migración incremental {name} para el proyecto Supabase dedicado de Loyvanta.
-- Generado con: python3 infra/supabase/dedicated-setup.py --incremental {name}
-- Lo ejecuta un operador autorizado (rol postgres), nunca la cuenta del runtime.
-- Idempotente: si la migración ya está registrada (terminada, sin revertir y con el mismo
-- checksum) y sus tablas existen, no cambia nada.
-- Si algo no cuadra (estado intermedio o permisos inesperados), revierte la transacción.""",
         "BEGIN;", "SET LOCAL lock_timeout = '5s';", "SET LOCAL search_path TO loyvanta;",
         f"""DO $guard$ BEGIN
  IF to_regclass('loyvanta."_prisma_migrations"') IS NULL OR to_regrole('loyvanta_runtime') IS NULL THEN
    RAISE EXCEPTION 'El proyecto no está inicializado con dedicated-setup.py; abortar';
  END IF;
  IF (SELECT count(DISTINCT migration_name) FROM loyvanta."_prisma_migrations"
      WHERE migration_name IN ({prev}) AND finished_at IS NOT NULL AND rolled_back_at IS NULL) <> {len(previous)} THEN
    RAISE EXCEPTION 'Faltan migraciones anteriores a {name}; abortar';
  END IF;
END $guard$;""",
         f"""DO $apply$
DECLARE
  -- Registros vigentes (los revertidos con `migrate resolve --rolled-back` no cuentan).
  active integer := (SELECT count(*) FROM loyvanta."_prisma_migrations"
                     WHERE migration_name = '{name}' AND rolled_back_at IS NULL);
  -- Aplicada de verdad: terminó, no se revirtió y es este mismo archivo (mismo checksum).
  applied boolean := EXISTS (SELECT 1 FROM loyvanta."_prisma_migrations"
                             WHERE migration_name = '{name}' AND rolled_back_at IS NULL
                               AND finished_at IS NOT NULL AND checksum = '{checksum}');
BEGIN
  IF active = 1 AND applied AND {all_exist} THEN
    RAISE NOTICE 'La migración {name} ya estaba aplicada; solo se revisan permisos';
  ELSIF active = 0 AND {none_exist} THEN
    EXECUTE $migration$
{body}
$migration$;
    INSERT INTO loyvanta."_prisma_migrations" (id, checksum, finished_at, migration_name, started_at, applied_steps_count)
    VALUES (gen_random_uuid()::text, '{checksum}', now(), '{name}', now(), 1);
  ELSE
    RAISE EXCEPTION 'Estado intermedio de {name} (registro sin terminar, con otro checksum, repetido o tablas a medias); abortar';
  END IF;
END $apply$;"""]
    for table in tables:
        p.append(f'GRANT {", ".join(GRANTS[table])} ON loyvanta."{table}" TO loyvanta_runtime;')
        p.append(f'ALTER TABLE loyvanta."{table}" ENABLE ROW LEVEL SECURITY;')
        p.append(f"""DO $policy$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'loyvanta' AND tablename = '{table}' AND policyname = 'loyvanta_runtime_access') THEN
    CREATE POLICY loyvanta_runtime_access ON loyvanta."{table}" FOR ALL TO loyvanta_runtime USING (true) WITH CHECK (true);
  END IF;
END $policy$;""")
    if "SuperAdmin" in tables:
        p.append(guard_sql())
    revokes = "\n".join(f'    REVOKE ALL ON loyvanta."{t}" FROM anon, authenticated;' for t in tables)
    if tables:
        p.append(f"""DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
{revokes}
  END IF;
END $$;""")
    p.append(verify_block([t for t in GRANTS if t in applied_tables(applied)]))
    p.append("COMMIT;")
    return "\n\n".join(p) + "\n"


def applied_tables(applied):
    return [t for _, raw in applied for t in created_tables(raw)]


if __name__ == "__main__":
    args = sys.argv[1:]
    if args == ["--verify"]:
        sys.stdout.write("BEGIN;\n\n" + verify_block() + "\n\nROLLBACK;\n")
    elif len(args) == 2 and args[0] == "--incremental":
        sys.stdout.write(incremental_sql(args[1]))
    elif len(args) == 2 and args[0] == "--until":
        sys.stdout.write(setup_sql(args[1]))
    elif args == ["--migrations-read"]:
        sys.stdout.write(migrations_read_file_sql())
    elif args:
        raise SystemExit("Uso: dedicated-setup.py [--verify | --incremental MIGRACIÓN | --until MIGRACIÓN | --migrations-read]")
    else:
        sys.stdout.write(setup_sql())
