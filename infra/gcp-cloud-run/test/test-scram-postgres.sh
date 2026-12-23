#!/usr/bin/env bash
# Comprueba contra un PostgreSQL real que el verificador de setup.sh funciona:
# 1. Con la misma sal, el verificador calculado es idéntico al que genera PostgreSQL.
# 2. Tras `ALTER ROLE ... PASSWORD '<verificador>'` se inicia sesión con la contraseña.
# 3. El verificador en sí no sirve como contraseña.
#
# Con PG_TEST_ADMIN_URL (p. ej. el servicio postgres de CI) usa ese servidor. Sin ella crea un
# clúster local temporal `gcr` en el puerto 5506 (Debian/Ubuntu, como root) y lo borra al final.
# Solo usa contraseñas de prueba generadas al momento.
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=../setup.sh
source "$here/../setup.sh"
set -euo pipefail

created_cluster=false
cleanup() {
  if [[ -n "${ADMIN_URL:-}" ]]; then
    psql "$ADMIN_URL" -qc "DROP ROLE IF EXISTS scram_pg_probe; DROP ROLE IF EXISTS scram_setup_probe" >/dev/null 2>&1 || true
  fi
  if [[ "$created_cluster" == true ]]; then pg_dropcluster --stop 16 gcr >/dev/null 2>&1 || true; fi
}
trap cleanup EXIT

if [[ -n "${PG_TEST_ADMIN_URL:-}" ]]; then
  ADMIN_URL="$PG_TEST_ADMIN_URL"
else
  command -v pg_createcluster >/dev/null || { echo "Falta pg_createcluster o PG_TEST_ADMIN_URL" >&2; exit 1; }
  pg_createcluster 16 gcr -p 5506 --start >/dev/null
  created_cluster=true
  admin_password="$(openssl rand -hex 16)"
  su postgres -c "psql -p 5506 -qc \"CREATE ROLE scram_admin SUPERUSER LOGIN PASSWORD '$admin_password'\"" >/dev/null
  ADMIN_URL="postgresql://scram_admin:${admin_password}@127.0.0.1:5506/postgres?sslmode=disable"
fi
admin_uri_base="${ADMIN_URL%%\?*}"
host_port="${admin_uri_base#*@}"; host_port="${host_port%%/*}"

failures=0
check() { local name="$1"; shift; if "$@"; then printf 'ok   %s\n' "$name"; else printf 'FAIL %s\n' "$name"; failures=$((failures + 1)); fi; }

# 1. Mismo resultado que PostgreSQL con su propia sal.
pg_password="$(generate_db_password)"
psql "$ADMIN_URL" -qc "SET password_encryption = 'scram-sha-256'; CREATE ROLE scram_pg_probe LOGIN PASSWORD '$pg_password'" >/dev/null
pg_verifier="$(psql "$ADMIN_URL" -Atc "SELECT rolpassword FROM pg_authid WHERE rolname = 'scram_pg_probe'")"
pg_salt="$(printf '%s' "$pg_verifier" | sed 's/^SCRAM-SHA-256\$4096:\([^$]*\)\$.*/\1/')"
check "verificador idéntico al de PostgreSQL con la misma sal" \
  test "$(printf '%s' "$pg_password" | scram_verifier "$pg_salt")" == "$pg_verifier"

# 2. ALTER ROLE con el verificador (sal aleatoria) y conexión con la contraseña.
password="$(generate_db_password)"
verifier="$(printf '%s' "$password" | scram_verifier)"
psql "$ADMIN_URL" -qc "CREATE ROLE scram_setup_probe LOGIN" >/dev/null
psql "$ADMIN_URL" -qc "ALTER ROLE scram_setup_probe PASSWORD '$verifier'" >/dev/null
check "PostgreSQL guarda el verificador tal cual" \
  test "$(psql "$ADMIN_URL" -Atc "SELECT rolpassword FROM pg_authid WHERE rolname = 'scram_setup_probe'")" == "$verifier"
check "inicia sesión con la contraseña" \
  test "$(psql "postgresql://scram_setup_probe:${password}@${host_port}/postgres?sslmode=disable" -Atc "SELECT current_user")" == "scram_setup_probe"

# 3. Ni el verificador ni otra contraseña sirven.
check "el verificador no sirve como contraseña" bash -c \
  '! PGPASSWORD="$1" psql "postgresql://scram_setup_probe@$2/postgres?sslmode=disable" -Atc "SELECT 1" >/dev/null 2>&1' _ "$verifier" "$host_port"
check "una contraseña distinta se rechaza" bash -c \
  '! PGPASSWORD="$1" psql "postgresql://scram_setup_probe@$2/postgres?sslmode=disable" -Atc "SELECT 1" >/dev/null 2>&1' _ "$(generate_db_password)" "$host_port"

if (( failures > 0 )); then printf '\n%d prueba(s) fallaron\n' "$failures"; exit 1; fi
printf '\nEl verificador SCRAM funciona con PostgreSQL\n'
