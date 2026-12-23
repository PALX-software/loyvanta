#!/usr/bin/env bash
# Pruebas de setup.sh con gcloud simulado (sin red ni cuenta de Google Cloud):
# - el verificador SCRAM coincide con uno generado por PostgreSQL;
# - los secretos se generan una sola vez, con el formato esperado, y nunca aparecen en la
#   salida, en los argumentos de gcloud ni en archivos fuera del Secret Manager simulado;
# - la primera corrida se detiene antes de desplegar; la segunda despliega con versiones fijas;
# - --rotate db crea una versión nueva solo de la contraseña;
# - shellcheck (si está instalado).
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
script="$here/../setup.sh"
repo_root="$(cd "$here/../../.." && pwd)"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
failures=0
pass() { printf 'ok   %s\n' "$1"; }
fail() { printf 'FAIL %s\n' "$1"; failures=$((failures + 1)); }
check() { local name="$1"; shift; if "$@"; then pass "$name"; else fail "$name"; fi; }

# --- Verificador SCRAM contra un vector producido por PostgreSQL 16 -----------------------
# SET password_encryption = 'scram-sha-256'; CREATE ROLE ... PASSWORD 'vector-conocido-loyvanta-2026';
# SELECT rolpassword FROM pg_authid ...
expected='SCRAM-SHA-256$4096:ZLku8PMMJ2Yr64UK0cr1DQ==$UNOY7Eyv9rTC9FuAenGLJfYTZ9EJvLmMraLthbGovjU=:z90ulcZnasyiBgixBQshpBnm4LU/NfCTbFI2RG0N4ew='
# shellcheck source=../setup.sh
source "$script"
set -euo pipefail
actual="$(printf '%s' 'vector-conocido-loyvanta-2026' | scram_verifier 'ZLku8PMMJ2Yr64UK0cr1DQ==')"
check "verificador SCRAM igual al de PostgreSQL" test "$actual" == "$expected"
random_one="$(printf '%s' 'misma' | scram_verifier)"
random_two="$(printf '%s' 'misma' | scram_verifier)"
check "la sal del verificador es aleatoria" test "$random_one" != "$random_two"
check "sal de 16 bytes" python3 -I -c 'import base64,sys; s=sys.argv[1].split("$")[1].split(":")[1]; sys.exit(len(base64.b64decode(s)) != 16)' "$random_one"

# --- Corridas del script con gcloud simulado ------------------------------------------------
export GCLOUD_STUB_DIR="$tmp/gcloud" GCLOUD_STUB_PROJECT="loyvanta-prueba"
mkdir -p "$GCLOUD_STUB_DIR" "$tmp/home" "$tmp/work"
stub_path="$tmp/bin"
mkdir -p "$stub_path"
cp "$here/stub/gcloud" "$stub_path/gcloud"
chmod +x "$stub_path/gcloud"
store="$GCLOUD_STUB_DIR/store"

run_setup() {
  (cd "$tmp/work" && HOME="$tmp/home" PATH="$stub_path:$PATH" bash "$script" "$@")
}

out1="$(run_setup loyvanta-prueba us-east4 2>&1)" || { fail "primera corrida termina bien"; printf '%s\n' "$out1"; }
check "primera corrida guarda los tres secretos (versión 1)" test -f "$store/loyvanta-database-url.1" -a -f "$store/loyvanta-jwt-secret.1" -a -f "$store/loyvanta-lead-ip-hash-key.1"
db_url="$(cat "$store/loyvanta-database-url.1")"
jwt="$(cat "$store/loyvanta-jwt-secret.1")"
lead="$(cat "$store/loyvanta-lead-ip-hash-key.1")"
url_re='^postgresql://loyvanta_api\.vysrbcgyvezvoguwgbxb:([0-9a-f]{48})@aws-2-us-east-1\.pooler\.supabase\.com:5432/postgres\?sslmode=require&schema=loyvanta&connection_limit=2&pool_timeout=10$'
password=""
if [[ "$db_url" =~ $url_re ]]; then password="${BASH_REMATCH[1]}"; pass "DATABASE_URL con el formato esperado"; else fail "DATABASE_URL con el formato esperado"; fi
check "contraseña de al menos 32 caracteres alfanuméricos" test "${#password}" -ge 32
check "JWT_SECRET de al menos 48 caracteres" test "${#jwt}" -ge 48
check "LEAD_IP_HASH_KEY de al menos 40 caracteres" test "${#lead}" -ge 40
check "secretos sin salto de línea final" test "$(wc -l <"$store/loyvanta-database-url.1")" -eq 0

not_in() { # not_in <valor> <texto>
  [[ -n "$1" && "$2" != *"$1"* ]]
}
check "la salida no muestra la contraseña" not_in "$password" "$out1"
check "la salida no muestra DATABASE_URL" not_in "$db_url" "$out1"
check "la salida no muestra JWT_SECRET" not_in "$jwt" "$out1"
check "la salida no muestra LEAD_IP_HASH_KEY" not_in "$lead" "$out1"
calls="$(cat "$GCLOUD_STUB_DIR/calls.log")"
check "ningún argumento de gcloud lleva la contraseña" not_in "$password" "$calls"
check "ningún argumento de gcloud lleva JWT_SECRET" not_in "$jwt" "$calls"
check "secretos enviados por stdin (--data-file=-)" grep -q -- "secrets versions add loyvanta-database-url --project loyvanta-prueba --data-file=-" "$GCLOUD_STUB_DIR/calls.log"
leaked_files="$(grep -rlF -e "$password" -e "$jwt" "$tmp/home" "$tmp/work" "$repo_root/infra" 2>/dev/null || true)"
check "no se escriben secretos a disco fuera del Secret Manager simulado" test -z "$leaked_files"

verifier="$(printf '%s\n' "$out1" | sed -n "s/^ALTER ROLE loyvanta_api PASSWORD '\(SCRAM-SHA-256\$4096:[^']*\)';$/\1/p")"
check "imprime el ALTER ROLE con el verificador" test -n "$verifier"
salt="$(printf '%s' "$verifier" | sed 's/^SCRAM-SHA-256\$4096:\([^$]*\)\$.*/\1/')"
check "el verificador corresponde a la contraseña guardada" test "$(printf '%s' "$password" | scram_verifier "$salt")" == "$verifier"
check "la primera corrida no despliega (espera el verificador)" bash -c '! grep -q "^run deploy" "$1"' _ "$GCLOUD_STUB_DIR/calls.log"
check "la cuenta de servicio solo recibe secretAccessor sobre los secretos" bash -c '
  grep -q "secrets add-iam-policy-binding loyvanta-jwt-secret .*--member=serviceAccount:loyvanta-api@loyvanta-prueba.iam.gserviceaccount.com --role=roles/secretmanager.secretAccessor" "$1" &&
  ! grep -q "projects add-iam-policy-binding.*loyvanta-api@" "$1"' _ "$GCLOUD_STUB_DIR/calls.log"

: >"$GCLOUD_STUB_DIR/calls.log"
out2="$(run_setup loyvanta-prueba us-east4 2>&1)" || { fail "segunda corrida termina bien"; printf '%s\n' "$out2"; }
check "la segunda corrida no regenera secretos" test ! -e "$store/loyvanta-database-url.2" -a ! -e "$store/loyvanta-jwt-secret.2"
check "la segunda corrida no imprime verificador" not_in "ALTER ROLE" "$out2"
deploy_call="$(grep '^run deploy' "$GCLOUD_STUB_DIR/calls.log" || true)"
check "despliega loyvanta-api" test -n "$deploy_call"
for flag in "--source $repo_root/server" "--region us-east4" \
    "--image us-east4-docker.pkg.dev/loyvanta-prueba/loyvanta/loyvanta-api" \
    "--service-account loyvanta-api@loyvanta-prueba.iam.gserviceaccount.com" \
    "--allow-unauthenticated" "--min-instances 0" "--max-instances 2" "--concurrency 40" \
    "--cpu 1" "--memory 512Mi" "--timeout 60" "--port 8080" \
    "--update-secrets DATABASE_URL=loyvanta-database-url:1,JWT_SECRET=loyvanta-jwt-secret:1,LEAD_IP_HASH_KEY=loyvanta-lead-ip-hash-key:1" \
    "--update-env-vars NODE_ENV=production,IMAGE_STORAGE=disabled,CLIENT_URL=https://loyvanta.zeqhora.com"; do
  if [[ "$deploy_call" == *"$flag"* ]]; then pass "deploy usa $flag"; else fail "deploy usa $flag"; fi
done
check "imprime la URL y el comando de comprobación" grep -q "curl -fsS https://loyvanta-api-abc123-uk.a.run.app/health" <<<"$out2"
check "la segunda corrida tampoco muestra secretos" not_in "$password" "$out2"

: >"$GCLOUD_STUB_DIR/calls.log"
out3="$(run_setup loyvanta-prueba us-east4 --rotate db 2>&1)" || { fail "--rotate db termina bien"; printf '%s\n' "$out3"; }
check "--rotate db crea la versión 2 de DATABASE_URL" test -f "$store/loyvanta-database-url.2"
check "--rotate db no toca JWT_SECRET ni LEAD_IP_HASH_KEY" test ! -e "$store/loyvanta-jwt-secret.2" -a ! -e "$store/loyvanta-lead-ip-hash-key.2"
new_url="$(cat "$store/loyvanta-database-url.2")"
check "la contraseña rotada es distinta" test "$new_url" != "$db_url"
check "--rotate db imprime un verificador nuevo y no despliega" bash -c 'grep -q "ALTER ROLE loyvanta_api" <<<"$1" && ! grep -q "^run deploy" "$2"' _ "$out3" "$GCLOUD_STUB_DIR/calls.log"
check "--rotate db no muestra la URL nueva" not_in "$new_url" "$out3"
: >"$GCLOUD_STUB_DIR/calls.log"
run_setup loyvanta-prueba us-east4 >/dev/null 2>&1 || fail "despliegue tras rotar"
check "tras rotar, el despliegue fija la versión 2" grep -q "DATABASE_URL=loyvanta-database-url:2,JWT_SECRET=loyvanta-jwt-secret:1" "$GCLOUD_STUB_DIR/calls.log"

check "rechaza un PROJECT_ID inválido" bash -c '! (cd "$1" && PATH="$2:$PATH" bash "$3" "Proyecto Malo" >/dev/null 2>&1)' _ "$tmp/work" "$stub_path" "$script"
check "rechaza un --rotate desconocido" bash -c '! (cd "$1" && PATH="$2:$PATH" bash "$3" loyvanta-prueba --rotate todo >/dev/null 2>&1)' _ "$tmp/work" "$stub_path" "$script"

# --- Sin checkout: clona una sola vez en ~/loyvanta --------------------------------------
fake_repo="$tmp/fake-repo"
mkdir -p "$fake_repo/server"
echo "FROM scratch" >"$fake_repo/server/Dockerfile"
git -C "$fake_repo" init -q
git -C "$fake_repo" -c user.name=prueba -c user.email=prueba@example.invalid add -A
git -C "$fake_repo" -c user.name=prueba -c user.email=prueba@example.invalid commit -qm prueba
cp "$script" "$tmp/setup-suelto.sh"
: >"$GCLOUD_STUB_DIR/calls.log"
(cd "$tmp/work" && HOME="$tmp/home" PATH="$stub_path:$PATH" LOYVANTA_REPO_URL="file://$fake_repo" \
  bash "$tmp/setup-suelto.sh" loyvanta-prueba >/dev/null 2>&1) || fail "corrida sin checkout"
check "sin checkout clona el repositorio en ~/loyvanta" test -f "$tmp/home/loyvanta/server/Dockerfile"
check "sin checkout despliega desde ~/loyvanta/server" grep -q -- "--source $tmp/home/loyvanta/server" "$GCLOUD_STUB_DIR/calls.log"

# --- shellcheck ----------------------------------------------------------------------------
if command -v shellcheck >/dev/null; then
  check "shellcheck" shellcheck -x "$script" "$here/test-setup.sh" "$here/test-scram-postgres.sh" "$here/stub/gcloud"
else
  printf 'skip shellcheck (no instalado)\n'
fi

if (( failures > 0 )); then printf '\n%d prueba(s) fallaron\n' "$failures"; exit 1; fi
printf '\nTodas las pruebas de setup.sh pasaron\n'
