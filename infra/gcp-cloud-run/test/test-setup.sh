#!/usr/bin/env bash
# Pruebas de setup.sh con gcloud y curl simulados (sin red ni cuenta de Google Cloud).
# Se puede correr desde cualquier carpeta (CI lo corre desde la raíz del repositorio).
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
contains() { [[ "$2" == *"$1"* ]]; }      # contains <aguja> <texto>
not_in() { [[ -n "$1" && "$2" != *"$1"* ]]; }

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

# --- Entorno simulado --------------------------------------------------------------------
export GCLOUD_STUB_PROJECT="loyvanta-prueba" LOYVANTA_READY_ATTEMPTS=2 LOYVANTA_READY_DELAY_S=0 LOYVANTA_RETRY_DELAY_S=0
unset LOYVANTA_CLIENT_URL
stub_path="$tmp/bin"
mkdir -p "$stub_path" "$tmp/home" "$tmp/work"
cp "$here/stub/gcloud" "$here/stub/curl" "$stub_path/"
chmod +x "$stub_path/gcloud" "$stub_path/curl"

use_stub_dir() { # cambia a un Secret Manager / Cloud Run simulado limpio
  export GCLOUD_STUB_DIR="$tmp/$1"
  mkdir -p "$GCLOUD_STUB_DIR"
  store="$GCLOUD_STUB_DIR/store"
}
reset_logs() { : >"$GCLOUD_STUB_DIR/calls.log"; : >"$GCLOUD_STUB_DIR/curl.log"; }
run_setup() {
  (cd "$tmp/work" && HOME="$tmp/home" PATH="$stub_path:$PATH" bash "$script" "$@")
}
calls() { cat "$GCLOUD_STUB_DIR/calls.log"; }
annotation() { sed -n "s/^$1=//p" "$GCLOUD_STUB_DIR/state/secrets/loyvanta-database-url/annotations" 2>/dev/null; }
no_deploy() { ! grep -q "^run deploy" "$GCLOUD_STUB_DIR/calls.log"; }
all_output=""

# --- 1. Primera instalación: genera secretos, imprime el verificador y se detiene ----------
use_stub_dir main
reset_logs
out="$(run_setup loyvanta-prueba us-east4 2>&1)" || { fail "primera corrida termina bien"; printf '%s\n' "$out"; }
all_output+="$out"
check "guarda los cuatro secretos (versión 1)" test -f "$store/loyvanta-database-url.1" -a -f "$store/loyvanta-jwt-secret.1" -a -f "$store/loyvanta-lead-ip-hash-key.1" -a -f "$store/loyvanta-totp-key.1"
db_url="$(cat "$store/loyvanta-database-url.1")"
jwt="$(cat "$store/loyvanta-jwt-secret.1")"
lead="$(cat "$store/loyvanta-lead-ip-hash-key.1")"
totp_key="$(cat "$store/loyvanta-totp-key.1")"
url_re='^postgresql://loyvanta_api\.vysrbcgyvezvoguwgbxb:([0-9a-f]{48})@aws-2-us-east-1\.pooler\.supabase\.com:5432/postgres\?sslmode=require&schema=loyvanta&connection_limit=2&pool_timeout=10$'
password=""
if [[ "$db_url" =~ $url_re ]]; then password="${BASH_REMATCH[1]}"; pass "DATABASE_URL con el formato esperado"; else fail "DATABASE_URL con el formato esperado"; fi
check "contraseña de al menos 32 caracteres alfanuméricos" test "${#password}" -ge 32
check "JWT_SECRET de al menos 48 caracteres" test "${#jwt}" -ge 48
check "LEAD_IP_HASH_KEY de al menos 40 caracteres" test "${#lead}" -ge 40
check "TOTP_ENCRYPTION_KEY de al menos 48 caracteres" test "${#totp_key}" -ge 48
check "TOTP_ENCRYPTION_KEY distinta de JWT_SECRET" test "$totp_key" != "$jwt"
check "la cuenta loyvanta-api puede leer la llave TOTP" grep -q "secrets add-iam-policy-binding loyvanta-totp-key .*--member=serviceAccount:loyvanta-api@" "$GCLOUD_STUB_DIR/calls.log"
check "secretos sin salto de línea final" test "$(wc -l <"$store/loyvanta-database-url.1")" -eq 0
check "secretos enviados por stdin (--data-file=-)" grep -q -- "secrets versions add loyvanta-database-url --project loyvanta-prueba --data-file=-" "$GCLOUD_STUB_DIR/calls.log"
check "la versión nueva queda pendiente" test "$(annotation loyvanta-db-pending)" == 1
check "todavía no hay versión confirmada" test -z "$(annotation loyvanta-db-confirmed)"
verifier="$(printf '%s\n' "$out" | sed -n "s/^ALTER ROLE loyvanta_api PASSWORD '\(SCRAM-SHA-256\$4096:[^']*\)';$/\1/p")"
check "imprime el ALTER ROLE con el verificador" test -n "$verifier"
salt="$(printf '%s' "$verifier" | sed 's/^SCRAM-SHA-256\$4096:\([^$]*\)\$.*/\1/')"
check "el verificador corresponde a la contraseña guardada" test "$(printf '%s' "$password" | scram_verifier "$salt")" == "$verifier"
check "indica correr con --confirm-db-applied" contains "setup.sh loyvanta-prueba us-east4 --confirm-db-applied" "$out"
check "la primera corrida no despliega" no_deploy
check "la cuenta loyvanta-api solo recibe secretAccessor sobre los secretos" bash -c '
  grep -q "secrets add-iam-policy-binding loyvanta-jwt-secret .*--member=serviceAccount:loyvanta-api@loyvanta-prueba.iam.gserviceaccount.com --role=roles/secretmanager.secretAccessor" "$1" &&
  ! grep -q "projects add-iam-policy-binding.*loyvanta-api@" "$1"' _ "$GCLOUD_STUB_DIR/calls.log"

# --- 2. Sin --confirm-db-applied no despliega una contraseña sin confirmar ----------------
reset_logs
if out="$(run_setup loyvanta-prueba us-east4 2>&1)"; then fail "sin confirmación la instalación inicial se detiene"; else pass "sin confirmación la instalación inicial se detiene"; fi
all_output+="$out"
check "explica que falta --confirm-db-applied" contains "--confirm-db-applied" "$out"
check "no regenera secretos" test ! -e "$store/loyvanta-database-url.2" -a ! -e "$store/loyvanta-jwt-secret.2"
check "no despliega" no_deploy

# --- 3. Primera instalación confirmada: despliega, comprueba /ready y confirma -------------
reset_logs
out="$(run_setup loyvanta-prueba us-east4 --confirm-db-applied 2>&1)" || { fail "despliegue inicial confirmado"; printf '%s\n' "$out"; }
all_output+="$out"
deploy_call="$(grep '^run deploy' "$GCLOUD_STUB_DIR/calls.log" || true)"
check "despliega loyvanta-api" test -n "$deploy_call"
for flag in "--source $repo_root/server" "--region us-east4" \
    "--image us-east4-docker.pkg.dev/loyvanta-prueba/loyvanta/loyvanta-api" \
    "--build-service-account projects/loyvanta-prueba/serviceAccounts/loyvanta-build@loyvanta-prueba.iam.gserviceaccount.com" \
    "--service-account loyvanta-api@loyvanta-prueba.iam.gserviceaccount.com" \
    "--allow-unauthenticated" "--min-instances 0" "--max-instances 1 " "--concurrency 40" \
    "--cpu 1" "--memory 512Mi" "--timeout 60" "--port 8080" \
    "--update-secrets DATABASE_URL=loyvanta-database-url:1,JWT_SECRET=loyvanta-jwt-secret:1,LEAD_IP_HASH_KEY=loyvanta-lead-ip-hash-key:1,TOTP_ENCRYPTION_KEY=loyvanta-totp-key:1" \
    "--update-env-vars NODE_ENV=production,IMAGE_STORAGE=disabled,CLIENT_URL=https://loyvanta.zeqhora.com"; do
  if contains "$flag" "$deploy_call"; then pass "deploy usa $flag"; else fail "deploy usa $flag"; fi
done
check "un servicio nuevo no usa --no-traffic" not_in "--no-traffic" "$deploy_call"
check "comprueba /ready del servicio" grep -qx "https://loyvanta-api-abc123-uk.a.run.app/ready" "$GCLOUD_STUB_DIR/curl.log"
check "marca la versión 1 como confirmada" test "$(annotation loyvanta-db-confirmed)" == 1
check "imprime la URL y el comando de comprobación" contains "curl -fsS https://loyvanta-api-abc123-uk.a.run.app/health" "$out"
check "cuenta de compilación dedicada con Cloud Run Builder" grep -q "projects add-iam-policy-binding loyvanta-prueba --member=serviceAccount:loyvanta-build@loyvanta-prueba.iam.gserviceaccount.com --role=roles/run.builder" "$GCLOUD_STUB_DIR/calls.log"
check "no toca la cuenta de cómputo predeterminada" bash -c '! grep -q "compute@developer" "$1"' _ "$GCLOUD_STUB_DIR/calls.log"
policy="$GCLOUD_STUB_DIR/state/ar/loyvanta.cleanup.json"
check "política de limpieza: conserva las últimas 3 imágenes, la imagen en servicio y la anterior, y borra el resto" python3 -I -c '
import json, sys
rules = json.load(open(sys.argv[1]))
keep = [r for r in rules if r["action"]["type"] == "Keep"]
delete = [r for r in rules if r["action"]["type"] == "Delete"]
recent = [r for r in keep if "mostRecentVersions" in r]
tagged = [r for r in keep if (r.get("condition") or {}).get("tagState") == "tagged"]
sys.exit(not (len(keep) == 2 and len(recent) == 1 and recent[0]["mostRecentVersions"]["keepCount"] == 3
              and len(tagged) == 1 and sorted(tagged[0]["condition"]["tagPrefixes"]) == ["anterior", "en-servicio", "latest"]
              and len(delete) == 1))' "$policy"
check "la limpieza se aplica sin modo de prueba" grep -q "set-cleanup-policies loyvanta .*--no-dry-run" "$GCLOUD_STUB_DIR/calls.log"

# --- 4. Corrida normal: misma versión confirmada, sin candidata ---------------------------
reset_logs
out="$(run_setup loyvanta-prueba us-east4 2>&1)" || { fail "corrida normal"; printf '%s\n' "$out"; }
all_output+="$out"
deploy_call="$(grep '^run deploy' "$GCLOUD_STUB_DIR/calls.log" || true)"
check "corrida normal despliega con la versión confirmada" contains "DATABASE_URL=loyvanta-database-url:1," "$deploy_call"
check "corrida normal también despliega una candidata sin tráfico" contains "--no-traffic --tag candidata" "$deploy_call"
check "corrida normal: comprueba /ready de la candidata" grep -qx "https://candidata---loyvanta-api-abc123-uk.a.run.app/ready" "$GCLOUD_STUB_DIR/curl.log"
check "corrida normal: pasa el tráfico y quita la etiqueta" grep -q "^run services update-traffic loyvanta-api .*--remove-tags candidata --to-latest" "$GCLOUD_STUB_DIR/calls.log"

# Corrida normal con migraciones pendientes: no mueve el tráfico y quita la etiqueta.
echo MIGRATIONS_PENDING >"$GCLOUD_STUB_DIR/ready"
serving_before="$(cat "$GCLOUD_STUB_DIR/state/run/serving")"
reset_logs
if out="$(run_setup loyvanta-prueba us-east4 2>&1)"; then fail "corrida normal con migraciones pendientes termina con error"; else pass "corrida normal con migraciones pendientes termina con error"; fi
all_output+="$out"
check "corrida normal con migraciones pendientes: no mueve el tráfico" bash -c '! grep -q -- "--to-latest" "$1"' _ "$GCLOUD_STUB_DIR/calls.log"
check "corrida normal con migraciones pendientes: el tráfico sigue en la revisión anterior" test "$(cat "$GCLOUD_STUB_DIR/state/run/serving")" == "$serving_before"
check "corrida normal con migraciones pendientes: quita la etiqueta candidata" test ! -e "$GCLOUD_STUB_DIR/state/run/tags/candidata"
check "corrida normal con migraciones pendientes: lo explica" contains "faltan migraciones que espera este código" "$out"
check "corrida normal con migraciones pendientes: indica volver a correr el script" contains "vuelve a correr el script" "$out"
rm "$GCLOUD_STUB_DIR/ready"
check "corrida normal no regenera secretos" test ! -e "$store/loyvanta-database-url.2"
check "corrida normal no imprime verificador" not_in "ALTER ROLE" "$out"

# --- 5. CLIENT_URL: se conserva el del servicio salvo LOYVANTA_CLIENT_URL ------------------
printf '%s' "https://otra.example.com" >"$GCLOUD_STUB_DIR/state/run/client_url"
reset_logs
run_setup loyvanta-prueba us-east4 >/dev/null 2>&1 || fail "corrida con CLIENT_URL existente"
check "conserva un CLIENT_URL distinto ya configurado" bash -c '! grep "^run deploy" "$1" | grep -q CLIENT_URL' _ "$GCLOUD_STUB_DIR/calls.log"
reset_logs
LOYVANTA_CLIENT_URL="https://loyvanta.com.mx" run_setup loyvanta-prueba us-east4 >/dev/null 2>&1 || fail "corrida con LOYVANTA_CLIENT_URL"
check "LOYVANTA_CLIENT_URL cambia CLIENT_URL" grep -q "^run deploy.*CLIENT_URL=https://loyvanta.com.mx" "$GCLOUD_STUB_DIR/calls.log"
reset_logs
if LOYVANTA_CLIENT_URL="http://loyvanta.com.mx/" run_setup loyvanta-prueba us-east4 >/dev/null 2>&1; then
  fail "rechaza un LOYVANTA_CLIENT_URL que no es origen HTTPS"
else
  pass "rechaza un LOYVANTA_CLIENT_URL que no es origen HTTPS"
fi
check "con CLIENT_URL inválido no despliega" no_deploy

# --- 6. Rotación de la contraseña --------------------------------------------------------
reset_logs
out="$(run_setup loyvanta-prueba us-east4 --rotate db 2>&1)" || { fail "--rotate db termina bien"; printf '%s\n' "$out"; }
all_output+="$out"
check "--rotate db crea la versión 2 pendiente" test -f "$store/loyvanta-database-url.2" -a "$(annotation loyvanta-db-pending)" == 2
check "--rotate db no toca JWT_SECRET, LEAD_IP_HASH_KEY ni la llave TOTP" test ! -e "$store/loyvanta-jwt-secret.2" -a ! -e "$store/loyvanta-lead-ip-hash-key.2" -a ! -e "$store/loyvanta-totp-key.2"
new_url="$(cat "$store/loyvanta-database-url.2")"
check "la contraseña rotada es distinta" test "$new_url" != "$db_url"
check "--rotate db imprime un verificador nuevo" contains "ALTER ROLE loyvanta_api" "$out"
check "--rotate db no despliega" no_deploy

reset_logs
out="$(run_setup loyvanta-prueba us-east4 2>&1)" || { fail "corrida con versión pendiente"; printf '%s\n' "$out"; }
check "con versión pendiente sin confirmar se sigue usando la confirmada" grep -q "^run deploy.*DATABASE_URL=loyvanta-database-url:1," "$GCLOUD_STUB_DIR/calls.log"
check "avisa que hay una versión pendiente" contains "pendiente" "$out"

# La base rechaza la contraseña nueva: la candidata no recibe tráfico.
echo fail >"$GCLOUD_STUB_DIR/ready"
reset_logs
if out="$(run_setup loyvanta-prueba us-east4 --confirm-db-applied 2>&1)"; then fail "candidata sin /ready termina con error"; else pass "candidata sin /ready termina con error"; fi
all_output+="$out"
check "despliega la candidata sin tráfico" grep -q "^run deploy.*DATABASE_URL=loyvanta-database-url:2,.*--no-traffic --tag candidata" "$GCLOUD_STUB_DIR/calls.log"
check "comprueba /ready de la candidata" grep -qx "https://candidata---loyvanta-api-abc123-uk.a.run.app/ready" "$GCLOUD_STUB_DIR/curl.log"
check "no mueve el tráfico si /ready falla" bash -c '! grep -q -- "--to-latest" "$1"' _ "$GCLOUD_STUB_DIR/calls.log"
check "quita la etiqueta de la candidata fallida" test ! -e "$GCLOUD_STUB_DIR/state/run/tags/candidata"
check "la versión 2 sigue pendiente y la 1 confirmada" test "$(annotation loyvanta-db-confirmed)" == 1 -a "$(annotation loyvanta-db-pending)" == 2
check "explica qué pasó" contains "El tráfico sigue en la revisión anterior" "$out"

# La contraseña funciona pero faltan migraciones: tampoco recibe tráfico y lo explica.
echo MIGRATIONS_PENDING >"$GCLOUD_STUB_DIR/ready"
reset_logs
if out="$(run_setup loyvanta-prueba us-east4 --confirm-db-applied 2>&1)"; then fail "candidata con migraciones pendientes termina con error"; else pass "candidata con migraciones pendientes termina con error"; fi
all_output+="$out"
check "con migraciones pendientes no mueve el tráfico" bash -c '! grep -q -- "--to-latest" "$1"' _ "$GCLOUD_STUB_DIR/calls.log"
check "con migraciones pendientes la versión 2 sigue pendiente" test "$(annotation loyvanta-db-confirmed)" == 1
check "explica que la conexión funciona y faltan migraciones" contains "sí se conectó a la base, pero faltan migraciones" "$out"

echo ok >"$GCLOUD_STUB_DIR/ready"
reset_logs
out="$(run_setup loyvanta-prueba us-east4 --confirm-db-applied 2>&1)" || { fail "candidata con /ready"; printf '%s\n' "$out"; }
all_output+="$out"
check "candidata con /ready: despliega sin tráfico" grep -q "^run deploy.*--no-traffic --tag candidata" "$GCLOUD_STUB_DIR/calls.log"
check "candidata con /ready: pasa el tráfico y quita la etiqueta" grep -q "^run services update-traffic loyvanta-api .*--remove-tags candidata --to-latest" "$GCLOUD_STUB_DIR/calls.log"
check "candidata con /ready: confirma la versión 2" test "$(annotation loyvanta-db-confirmed)" == 2
check "rechaza --confirm-db-applied junto con --rotate db" bash -c '! (cd "$1" && PATH="$2:$PATH" bash "$3" loyvanta-prueba --rotate db --confirm-db-applied >/dev/null 2>&1)' _ "$tmp/work" "$stub_path" "$script"

# --- 7. Si gcloud no puede listar versiones, no genera ni despliega nada --------------------
reset_logs
if GCLOUD_STUB_FAIL="secrets versions list" run_setup loyvanta-prueba us-east4 >/dev/null 2>&1; then
  fail "error al listar versiones detiene el script (instalación existente)"
else
  pass "error al listar versiones detiene el script (instalación existente)"
fi
check "sin versiones nuevas tras el error" test ! -e "$store/loyvanta-database-url.3" -a ! -e "$store/loyvanta-jwt-secret.2"
check "sin despliegue tras el error" no_deploy

use_stub_dir listfail
reset_logs
if GCLOUD_STUB_FAIL="secrets versions list" run_setup loyvanta-prueba us-east4 >/dev/null 2>&1; then
  fail "error al listar versiones detiene el script (instalación nueva)"
else
  pass "error al listar versiones detiene el script (instalación nueva)"
fi
check "instalación nueva: no genera secretos si falla la lista" bash -c '! ls "$1"/store/* >/dev/null 2>&1' _ "$GCLOUD_STUB_DIR"
check "instalación nueva: no despliega si falla la lista" no_deploy

# --- 8. El verificador se imprime aunque falle un paso posterior --------------------------
use_stub_dir iamfail
reset_logs
out="$( GCLOUD_STUB_FAIL="add-iam-policy-binding" run_setup loyvanta-prueba us-east4 2>&1 || true)"
all_output+="$out"
check "con IAM fallando, el verificador ya se imprimió" contains "ALTER ROLE loyvanta_api PASSWORD 'SCRAM-SHA-256" "$out"
check "con IAM fallando, la versión quedó pendiente" test "$(annotation loyvanta-db-pending)" == 1
iam_password="$(sed -n 's/^postgresql:\/\/[^:]*:\([0-9a-f]*\)@.*/\1/p' "$store/loyvanta-database-url.1")"

# --- 8b. --rotate all no regenera la llave TOTP (cambiarla invalida los segundos factores) --
use_stub_dir rotall
reset_logs
run_setup loyvanta-prueba us-east4 >/dev/null 2>&1 || true
reset_logs
out="$(run_setup loyvanta-prueba us-east4 --rotate all 2>&1 || true)"
all_output+="$out"
check "--rotate all regenera JWT_SECRET" test -f "$store/loyvanta-jwt-secret.2"
check "--rotate all no crea loyvanta-totp-key versión 2" test -f "$store/loyvanta-totp-key.1" -a ! -e "$store/loyvanta-totp-key.2"
check "--rotate all no regenera la llave TOTP en los argumentos de gcloud" bash -c '[[ $(grep -c "secrets versions add loyvanta-totp-key" "$1") == 0 ]]' _ "$GCLOUD_STUB_DIR/calls.log"
rotall_totp="$(cat "$store/loyvanta-totp-key.1")"
rotall_jwt="$(cat "$store/loyvanta-jwt-secret.2")"

# --- 9. Ningún secreto aparece en la salida, en argumentos ni en archivos ------------------
use_stub_dir main
rotated_password="$(sed -n 's/^postgresql:\/\/[^:]*:\([0-9a-f]*\)@.*/\1/p' "$store/loyvanta-database-url.2")"
for value in "$password" "$rotated_password" "$iam_password" "$db_url" "$new_url" "$jwt" "$lead" "$totp_key" "$rotall_totp" "$rotall_jwt"; do
  [[ -n "$value" ]] || { fail "valor de prueba vacío"; continue; }
  not_in "$value" "$all_output" || fail "un secreto aparece en la salida"
  ! grep -rqF -- "$value" "$tmp/main/calls.log" "$tmp/iamfail/calls.log" "$tmp/rotall/calls.log" || fail "un secreto aparece en los argumentos de gcloud"
  leaked="$(grep -rlF -- "$value" "$tmp/home" "$tmp/work" "$repo_root/infra" 2>/dev/null || true)"
  [[ -z "$leaked" ]] || fail "un secreto se escribió a disco: $leaked"
done
pass "ningún secreto en salida, argumentos de gcloud ni archivos fuera del Secret Manager simulado"

check "rechaza un PROJECT_ID inválido" bash -c '! (cd "$1" && PATH="$2:$PATH" bash "$3" "Proyecto Malo" >/dev/null 2>&1)' _ "$tmp/work" "$stub_path" "$script"
check "rechaza un --rotate desconocido" bash -c '! (cd "$1" && PATH="$2:$PATH" bash "$3" loyvanta-prueba --rotate todo >/dev/null 2>&1)' _ "$tmp/work" "$stub_path" "$script"

# --- 10. Sin checkout: clona una sola vez en ~/loyvanta -----------------------------------
use_stub_dir clone
fake_repo="$tmp/fake-repo"
mkdir -p "$fake_repo/server"
echo "FROM scratch" >"$fake_repo/server/Dockerfile"
git -C "$fake_repo" init -q
git -C "$fake_repo" -c user.name=prueba -c user.email=prueba@example.invalid add -A
git -C "$fake_repo" -c user.name=prueba -c user.email=prueba@example.invalid commit -qm prueba
cp "$script" "$tmp/setup-suelto.sh"
reset_logs
(cd "$tmp/work" && HOME="$tmp/home" PATH="$stub_path:$PATH" LOYVANTA_REPO_URL="file://$fake_repo" \
  bash "$tmp/setup-suelto.sh" loyvanta-prueba --secrets-only >/dev/null 2>&1) || fail "corrida sin checkout"
check "sin checkout clona el repositorio en ~/loyvanta" test -f "$tmp/home/loyvanta/server/Dockerfile"
check "la URL del repositorio por omisión es PALX-software/loyvanta" grep -q 'https://github.com/PALX-software/loyvanta}' "$script"

# --- shellcheck ----------------------------------------------------------------------------
if command -v shellcheck >/dev/null; then
  check "shellcheck" shellcheck -x "$script" "$here/test-setup.sh" "$here/test-scram-postgres.sh" "$here/stub/gcloud" "$here/stub/curl"
else
  printf 'skip shellcheck (no instalado)\n'
fi

if (( failures > 0 )); then printf '\n%d prueba(s) fallaron\n' "$failures"; exit 1; fi
printf '\nTodas las pruebas de setup.sh pasaron\n'
