#!/usr/bin/env bash
# Pruebas de setup-github-deploy.sh y deploy-api.sh con gcloud y curl simulados (sin red ni
# cuenta de Google Cloud). Se puede correr desde cualquier carpeta.
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
setup="$here/../setup.sh"
github="$here/../setup-github-deploy.sh"
deploy="$here/../deploy-api.sh"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
failures=0
pass() { printf 'ok   %s\n' "$1"; }
fail() { printf 'FAIL %s\n' "$1"; failures=$((failures + 1)); }
check() { local name="$1"; shift; if "$@"; then pass "$name"; else fail "$name"; fi; }
contains() { [[ "$2" == *"$1"* ]]; }
not_in() { [[ -n "$1" && "$2" != *"$1"* ]]; }

export GCLOUD_STUB_PROJECT="loyvanta-prueba" LOYVANTA_READY_ATTEMPTS=2 LOYVANTA_READY_DELAY_S=0 LOYVANTA_RETRY_DELAY_S=0
unset LOYVANTA_CLIENT_URL GITHUB_ACTIONS GITHUB_STEP_SUMMARY
stub_path="$tmp/bin"
mkdir -p "$stub_path" "$tmp/home" "$tmp/work"
cp "$here/stub/gcloud" "$here/stub/curl" "$stub_path/"
chmod +x "$stub_path/gcloud" "$stub_path/curl"

use_stub_dir() {
  export GCLOUD_STUB_DIR="$tmp/$1"
  mkdir -p "$GCLOUD_STUB_DIR"
  state="$GCLOUD_STUB_DIR/state"
}
reset_logs() { : >"$GCLOUD_STUB_DIR/calls.log"; : >"$GCLOUD_STUB_DIR/curl.log"; }
run_in_stub() { (cd "$tmp/work" && HOME="$tmp/home" PATH="$stub_path:$PATH" bash "$@"); }
calls() { cat "$GCLOUD_STUB_DIR/calls.log"; }
called() { grep -q -- "$1" "$GCLOUD_STUB_DIR/calls.log"; }
not_called() { ! grep -q -- "$1" "$GCLOUD_STUB_DIR/calls.log"; }
serving() { cat "$state/run/serving"; }
# Servicio ya instalado con setup.sh (primera corrida y confirmación de la contraseña).
install_service() {
  run_in_stub "$setup" loyvanta-prueba us-east4 >/dev/null 2>&1 || true
  run_in_stub "$setup" loyvanta-prueba us-east4 --confirm-db-applied >/dev/null 2>&1 || fail "setup.sh instala el servicio simulado"
}

deployer="loyvanta-deployer@loyvanta-prueba.iam.gserviceaccount.com"
provider_file() { cat "$state/wif/provider.loyvanta-deploy"; }
condition() { sed -n 's/^condition=//p' "$state/wif/provider.loyvanta-deploy"; }
pool_principal="principalSet://iam.googleapis.com/projects/123456789012/locations/global/workloadIdentityPools/github-actions"

# === setup-github-deploy.sh ==================================================================

# --- Sin setup.sh previo no crea nada -------------------------------------------------------
use_stub_dir vacio
reset_logs
if out="$(run_in_stub "$github" loyvanta-prueba us-east4 2>&1)"; then fail "sin servicio se detiene"; else pass "sin servicio se detiene"; fi
check "pide correr setup.sh primero" contains "corre primero infra/gcp-cloud-run/setup.sh" "$out"
check "sin servicio no crea el pool ni la cuenta" bash -c '! grep -qE "workload-identity-pools create|service-accounts create" "$1"' _ "$GCLOUD_STUB_DIR/calls.log"

# --- Instalación ----------------------------------------------------------------------------
use_stub_dir gh
install_service
reset_logs
out="$(run_in_stub "$github" loyvanta-prueba us-east4 2>&1)" || { fail "instalación termina bien"; printf '%s\n' "$out"; }
github_output="$out"
check "crea el pool github-actions" called "iam workload-identity-pools create github-actions --project loyvanta-prueba --location global"
check "crea el proveedor OIDC" called "iam workload-identity-pools providers create-oidc loyvanta-deploy"
check "emisor de GitHub Actions" grep -qx "issuer=https://token.actions.githubusercontent.com" "$state/wif/provider.loyvanta-deploy"
expected_condition="assertion.repository == 'PALX-software/loyvanta' && assertion.ref == 'refs/heads/master' && assertion.environment == 'production' && assertion.workflow_ref.endsWith('/.github/workflows/deploy-api.yml@refs/heads/master')"
check "condición: repositorio, master, production y flujo de despliegue" test "$(condition)" == "$expected_condition"
check "el mapeo expone repository_id, ref, environment y workflow_ref" bash -c '
  m="$(sed -n "s/^mapping=//p" "$1")"
  for a in google.subject=assertion.sub attribute.repository=assertion.repository attribute.repository_id=assertion.repository_id \
      attribute.ref=assertion.ref attribute.environment=assertion.environment attribute.workflow_ref=assertion.workflow_ref; do
    [[ ",$m," == *",$a,"* ]] || exit 1
  done' _ "$state/wif/provider.loyvanta-deploy"
check "crea la cuenta loyvanta-deployer" called "iam service-accounts create loyvanta-deployer --project loyvanta-prueba"
check "run.developer solo sobre el servicio loyvanta-api" called "run services add-iam-policy-binding loyvanta-api --project loyvanta-prueba --region us-east4 --member=serviceAccount:$deployer --role=roles/run.developer"
check "serviceAccountUser solo sobre la cuenta de ejecución" called "iam service-accounts add-iam-policy-binding loyvanta-api@loyvanta-prueba.iam.gserviceaccount.com --project loyvanta-prueba --member=serviceAccount:$deployer --role=roles/iam.serviceAccountUser"
check "artifactregistry.writer solo sobre el repositorio loyvanta" called "artifacts repositories add-iam-policy-binding loyvanta --project loyvanta-prueba --location us-east4 --member=serviceAccount:$deployer --role=roles/artifactregistry.writer"
check "workloadIdentityUser solo para el repositorio de GitHub" test "$(cat "$state/sa/$deployer.iam")" == "roles/iam.workloadIdentityUser $pool_principal/attribute.repository/PALX-software/loyvanta"
check "sin roles de proyecto para la cuenta desplegadora" bash -c '! grep -q "^projects add-iam-policy-binding.*loyvanta-deployer" "$1"' _ "$GCLOUD_STUB_DIR/calls.log"
check "sin acceso a Secret Manager para la cuenta desplegadora" bash -c '! grep -q "^secrets.*loyvanta-deployer" "$1"' _ "$GCLOUD_STUB_DIR/calls.log"
check "exactamente cuatro permisos otorgados" test "$(grep -c "add-iam-policy-binding" "$GCLOUD_STUB_DIR/calls.log")" -eq 4
check "sin llaves JSON" bash -c '! grep -qE "keys (create|upload)" "$1"' _ "$GCLOUD_STUB_DIR/calls.log"
check "audita las llaves creadas por usuarios" called "iam service-accounts keys list --iam-account $deployer --project loyvanta-prueba --managed-by=user"
for value in "GCP_WIF_PROVIDER = projects/123456789012/locations/global/workloadIdentityPools/github-actions/providers/loyvanta-deploy" \
    "GCP_DEPLOYER_SA  = $deployer" "GCP_PROJECT_ID   = loyvanta-prueba" "GCP_REGION       = us-east4" \
    "Required reviewers" "production"; do
  check "imprime: $value" contains "$value" "$out"
done
check "primero el environment y después las variables" python3 -I -c '
import sys
out = sys.argv[1]
env, var = out.index("Environment «production»"), out.index("Variables del repositorio")
sys.exit(not env < var)' "$out"
check "GCP_WIF_PROVIDER es la última variable (activa el flujo)" python3 -I -c '
import sys
out = sys.argv[1]
sys.exit(not max(out.index("GCP_DEPLOYER_SA"), out.index("GCP_PROJECT_ID"), out.index("GCP_REGION")) < out.index("GCP_WIF_PROVIDER ="))' "$out"
check "indica desactivar el bypass de administradores" contains "Allow administrators to bypass" "$out"
check "explica Prevent self-review con una sola persona" contains "Si solo una persona aprueba" "$out"
check "advierte no crear las variables sin revisores obligatorios" contains "NO sigas con el paso 2" "$out"
check "el script no usa llaves en ninguna parte" bash -c '! grep -qE "keys create|credential_file|GOOGLE_APPLICATION_CREDENTIALS" "$1"' _ "$github"

# --- Idempotencia --------------------------------------------------------------------------
iam_before="$(cat "$state/sa/$deployer.iam")"
reset_logs
out="$(run_in_stub "$github" loyvanta-prueba us-east4 2>&1)" || { fail "segunda corrida termina bien"; printf '%s\n' "$out"; }
check "segunda corrida: no vuelve a crear pool, proveedor ni cuenta" bash -c '! grep -qE "workload-identity-pools create|create-oidc|service-accounts create" "$1"' _ "$GCLOUD_STUB_DIR/calls.log"
check "segunda corrida: actualiza el proveedor con la misma condición" bash -c 'grep -q "providers update-oidc loyvanta-deploy" "$1"' _ "$GCLOUD_STUB_DIR/calls.log"
check "segunda corrida: misma condición" test "$(condition)" == "$expected_condition"
check "segunda corrida: sin permisos duplicados ni quitados" test "$(cat "$state/sa/$deployer.iam")" == "$iam_before"
check "segunda corrida: no quita nada" not_called "remove-iam-policy-binding"

# --- Con ID del repositorio: resiste renombres y quita la forma por nombre -----------------
reset_logs
out="$(run_in_stub "$github" loyvanta-prueba us-east4 --repository-id 987654321 2>&1)" || { fail "con --repository-id termina bien"; printf '%s\n' "$out"; }
check "con ID: la condición usa repository_id y no el nombre" bash -c '[[ "$1" == "assertion.repository_id == '"'"'987654321'"'"' && "* && "$1" != *"assertion.repository =="* ]]' _ "$(condition)"
check "con ID: sigue exigiendo master, production y el flujo" contains "assertion.ref == 'refs/heads/master' && assertion.environment == 'production' && assertion.workflow_ref.endsWith(" "$(condition)"
check "con ID: workloadIdentityUser solo para el ID del repositorio" test "$(cat "$state/sa/$deployer.iam")" == "roles/iam.workloadIdentityUser $pool_principal/attribute.repository_id/987654321"
check "con ID: quita la autorización por nombre" called "iam service-accounts remove-iam-policy-binding $deployer --project loyvanta-prueba --member=$pool_principal/attribute.repository/PALX-software/loyvanta --role=roles/iam.workloadIdentityUser"

# --- --repository-id vacío (p. ej. si falló gh api) no cae al nombre en silencio -------------
reset_logs
if out="$(run_in_stub "$github" loyvanta-prueba us-east4 --repository-id "" 2>&1)"; then fail "rechaza --repository-id vacío"; else pass "rechaza --repository-id vacío"; fi
check "--repository-id vacío: explica cómo obtener el ID" contains "gh api repos/PALX-software/loyvanta --jq .id" "$out"
check "--repository-id vacío: no cambia nada en Google Cloud" bash -c '! grep -qE "create|update-oidc|add-iam-policy-binding|remove-iam-policy-binding" "$1"' _ "$GCLOUD_STUB_DIR/calls.log"
check "--repository-id= vacío también se rechaza" bash -c '! (cd "$1" && PATH="$2:$PATH" bash "$3" loyvanta-prueba --repository-id= >/dev/null 2>&1)' _ "$tmp/work" "$stub_path" "$github"
check "la condición sigue usando el ID anterior" contains "assertion.repository_id == '987654321'" "$(condition)"

# --- El pool es exclusivo: otro proveedor detiene el script ---------------------------------
echo "condition=true" >"$state/wif/provider.otro"
reset_logs
if out="$(run_in_stub "$github" loyvanta-prueba us-east4 --repository-id 987654321 2>&1)"; then fail "otro proveedor en el pool detiene el script"; else pass "otro proveedor en el pool detiene el script"; fi
check "otro proveedor: indica cómo borrarlo" contains "providers delete otro" "$out"
check "otro proveedor: no toca la condición ni los permisos" bash -c '! grep -qE "update-oidc|add-iam-policy-binding" "$1"' _ "$GCLOUD_STUB_DIR/calls.log"
touch "$state/wif/provider.otro.deleted"
if out="$(run_in_stub "$github" loyvanta-prueba us-east4 --repository-id 987654321 2>&1)"; then fail "un proveedor borrado (DELETED) también cuenta"; else pass "un proveedor borrado (DELETED) también cuenta"; fi
check "explica el estado DELETED" contains "DELETED" "$out"
rm -f "$state/wif/provider.otro" "$state/wif/provider.otro.deleted"

# --- Proveedor propio borrado: se restaura y recibe la condición --------------------------
touch "$state/wif/provider.loyvanta-deploy.deleted"
reset_logs
run_in_stub "$github" loyvanta-prueba us-east4 --repository-id 987654321 >/dev/null 2>&1 || fail "proveedor propio borrado: termina bien"
check "restaura el proveedor borrado y lo actualiza" bash -c 'grep -q "providers undelete loyvanta-deploy" "$1" && grep -q "providers update-oidc loyvanta-deploy" "$1"' _ "$GCLOUD_STUB_DIR/calls.log"
check "el proveedor queda activo" test ! -e "$state/wif/provider.loyvanta-deploy.deleted"

# --- Permisos de más sobre la propia cuenta desplegadora detienen el script ------------------
echo "roles/iam.serviceAccountKeyAdmin user:otra@example.invalid" >>"$state/sa/$deployer.iam"
if out="$(run_in_stub "$github" loyvanta-prueba us-east4 --repository-id 987654321 2>&1)"; then fail "keyAdmin sobre la cuenta detiene el script"; else pass "keyAdmin sobre la cuenta detiene el script"; fi
check "keyAdmin: indica cómo quitarlo" contains "remove-iam-policy-binding $deployer --project loyvanta-prueba --member=user:otra@example.invalid --role=roles/iam.serviceAccountKeyAdmin" "$out"
grep -v serviceAccountKeyAdmin "$state/sa/$deployer.iam" >"$state/sa/iam.tmp"; mv "$state/sa/iam.tmp" "$state/sa/$deployer.iam"
run_in_stub "$github" loyvanta-prueba us-east4 --repository-id 987654321 >/dev/null 2>&1 || fail "sin permisos de más vuelve a terminar bien"

# --- Quita identidades ajenas que pudieran actuar como la cuenta ----------------------------
echo "roles/iam.serviceAccountTokenCreator user:alguien@example.invalid" >>"$state/sa/$deployer.iam"
reset_logs
run_in_stub "$github" loyvanta-prueba us-east4 --repository-id 987654321 >/dev/null 2>&1 || fail "corrida con identidad ajena"
check "quita serviceAccountTokenCreator de otra identidad" bash -c '! grep -q alguien "$1"' _ "$state/sa/$deployer.iam"

# --- Auditoría: roles de proyecto o llaves agregados a mano detienen el script --------------
printf '{"bindings": [{"role": "roles/editor", "members": ["serviceAccount:%s"]}, {"role": "roles/viewer", "members": ["user:otra@example.invalid"]}]}\n' "$deployer" >"$state/project-policy.json"
if out="$(run_in_stub "$github" loyvanta-prueba us-east4 --repository-id 987654321 2>&1)"; then
  fail "un rol de proyecto en la cuenta desplegadora detiene el script"
else
  pass "un rol de proyecto en la cuenta desplegadora detiene el script"
fi
check "indica cómo quitar el rol de proyecto" contains "gcloud projects remove-iam-policy-binding loyvanta-prueba --member=serviceAccount:$deployer --role=roles/editor" "$out"
rm "$state/project-policy.json"
echo "0123456789abcdef" >"$state/sa-keys"
if out="$(run_in_stub "$github" loyvanta-prueba us-east4 --repository-id 987654321 2>&1)"; then
  fail "una llave de la cuenta desplegadora detiene el script"
else
  pass "una llave de la cuenta desplegadora detiene el script"
fi
check "indica cómo borrar la llave" contains "keys delete 0123456789abcdef --iam-account $deployer" "$out"
rm "$state/sa-keys"

check "rechaza un repositorio con caracteres inválidos" bash -c '! (cd "$1" && PATH="$2:$PATH" bash "$3" loyvanta-prueba --repository "x/y'"'"' || true" >/dev/null 2>&1)' _ "$tmp/work" "$stub_path" "$github"
check "rechaza un ID de repositorio no numérico" bash -c '! (cd "$1" && PATH="$2:$PATH" bash "$3" loyvanta-prueba --repository-id "1 || true" >/dev/null 2>&1)' _ "$tmp/work" "$stub_path" "$github"
check "el pool, proveedor y cuenta se ven en la salida solo con valores no secretos" not_in "PRIVATE KEY" "$github_output"

# === deploy-api.sh ===========================================================================
use_stub_dir deploy
install_service
image_base="us-east4-docker.pkg.dev/loyvanta-prueba/loyvanta/loyvanta-api"
digest_a="sha256:$(printf 'a%.0s' {1..64})"
digest_b="sha256:$(printf 'b%.0s' {1..64})"
digest_c="sha256:$(printf 'c%.0s' {1..64})"
candidate_host="candidata-ci---loyvanta-api-abc123-uk.a.run.app"
service_host="loyvanta-api-abc123-uk.a.run.app"
mkdir -p "$GCLOUD_STUB_DIR/ready.d"
deploy_out=""
run_deploy() { run_in_stub "$deploy" loyvanta-prueba us-east4 "$@"; }

# --- Despliegue correcto -----------------------------------------------------------------
before="$(serving)"
reset_logs
out="$(run_deploy "$image_base@$digest_a" 2>&1)" || { fail "despliegue correcto"; printf '%s\n' "$out"; }
deploy_out+="$out"
deploy_call="$(grep '^run deploy' "$GCLOUD_STUB_DIR/calls.log" || true)"
deploy_re="^run deploy loyvanta-api --project loyvanta-prueba --region us-east4 --image $image_base@$digest_a --revision-suffix ci-[0-9]{14}-[0-9a-f]{4} --no-traffic --tag candidata-ci --quiet$"
check "despliega solo la imagen, sin tráfico, con etiqueta y nombre ci-…" bash -c '[[ "$1" =~ $2 ]]' _ "$deploy_call" "$deploy_re"
for flag in --update-secrets --set-secrets --update-env-vars --set-env-vars --service-account --source --allow-unauthenticated; do
  check "no cambia la configuración ($flag)" not_in "$flag" "$deploy_call"
done
check "comprueba /ready de la candidata" grep -qx "https://$candidate_host/ready" "$GCLOUD_STUB_DIR/curl.log"
new_rev="$(cat "$state/run/latest")"
check "la revisión candidata se llama loyvanta-api-ci-…" bash -c '[[ "$1" =~ ^loyvanta-api-ci-[0-9]{14}-[0-9a-f]{4}$ ]]' _ "$new_rev"
check "pasa el tráfico a la candidata por nombre" called "run services update-traffic loyvanta-api --project loyvanta-prueba --region us-east4 --to-revisions $new_rev=100 --quiet"
check "quita la etiqueta después de comprobar el servicio" bash -c 'grep "update-traffic" "$1" | tail -1 | grep -q -- "--remove-tags candidata-ci"' _ "$GCLOUD_STUB_DIR/calls.log"
check "la candidata recibe el tráfico" test "$(serving)" == "$new_rev"
check "comprueba /ready del servicio después de pasar el tráfico" grep -qx "https://$service_host/ready" "$GCLOUD_STUB_DIR/curl.log"
check "la comprobación del servicio va después del cambio de tráfico" bash -c 'tail -1 "$1" | grep -qx "https://$2/ready"' _ "$GCLOUD_STUB_DIR/curl.log" "$service_host"
check "marca la imagen con en-servicio" test "$(cat "$state/ar/tags/en-servicio")" == "$digest_a"
check "indica cómo revertir a la revisión anterior" contains "--to-revisions $before=100" "$out"
check "la etiqueta candidata-ci ya no existe" test ! -e "$state/run/tags/candidata-ci"

# --- Segundo despliegue: la imagen anterior queda marcada como «anterior» --------------------
reset_logs
run_deploy "$image_base@$digest_b" >/dev/null 2>&1 || fail "segundo despliegue"
check "la imagen anterior queda como «anterior»" test "$(cat "$state/ar/tags/anterior")" == "$digest_a"
check "la nueva queda como «en-servicio»" test "$(cat "$state/ar/tags/en-servicio")" == "$digest_b"
summary="$tmp/summary.md"
reset_logs
GITHUB_STEP_SUMMARY="$summary" run_deploy "$image_base@$digest_b" >/dev/null 2>&1 || fail "redespliegue de la misma imagen"
check "redesplegar la misma imagen no la marca como «anterior»" test "$(cat "$state/ar/tags/anterior")" == "$digest_a"
check "escribe el resumen del job con el comando para revertir" grep -q "update-traffic loyvanta-api" "$summary"

# --- Migraciones pendientes: no mueve tráfico ------------------------------------------------
before="$(serving)"
echo MIGRATIONS_PENDING >"$GCLOUD_STUB_DIR/ready.d/$candidate_host"
reset_logs
if out="$(GITHUB_ACTIONS=true run_deploy "$image_base@$digest_c" 2>&1)"; then fail "con migraciones pendientes falla"; else pass "con migraciones pendientes falla"; fi
deploy_out+="$out"
check "con migraciones pendientes no mueve el tráfico" bash -c '! grep -qE "update-traffic.*--to-(revisions|latest)" "$1"' _ "$GCLOUD_STUB_DIR/calls.log"
check "con migraciones pendientes quita la etiqueta candidata-ci (sin URL pública a la revisión)" test ! -e "$state/run/tags/candidata-ci"
check "lo avisa" contains "Se quitó la etiqueta candidata-ci" "$out"
check "con migraciones pendientes el tráfico sigue en la revisión anterior" test "$(serving)" == "$before"
check "explica que faltan migraciones" contains "no tiene aplicadas todas las migraciones" "$out"
check "anotación de error para GitHub Actions" contains "::error::la revisión candidata" "$out"
check "no marca la imagen fallida como en-servicio" test "$(cat "$state/ar/tags/en-servicio")" == "$digest_b"

echo MIGRATIONS_UNREADABLE >"$GCLOUD_STUB_DIR/ready.d/$candidate_host"
reset_logs
if out="$(run_deploy "$image_base@$digest_c" 2>&1)"; then fail "sin lectura de _prisma_migrations falla"; else pass "sin lectura de _prisma_migrations falla"; fi
check "una candidata fallida anterior no impide reintentar" contains "es de este despliegue y no recibe tráfico" "$out"
check "sin lectura de migraciones también quita la etiqueta" test ! -e "$state/run/tags/candidata-ci"
check "explica cómo dar lectura de _prisma_migrations" contains "20261225000000_runtime_lee_migraciones.sql" "$out"
check "sin lectura de migraciones no mueve el tráfico" test "$(serving)" == "$before"

echo fail >"$GCLOUD_STUB_DIR/ready.d/$candidate_host"
reset_logs
if out="$(run_deploy "$image_base@$digest_c" 2>&1)"; then fail "candidata sin respuesta falla"; else pass "candidata sin respuesta falla"; fi
check "explica que la revisión no respondió" contains "no respondió a tiempo" "$out"
check "candidata sin respuesta no mueve el tráfico" test "$(serving)" == "$before"
check "candidata sin respuesta: sin etiqueta candidata-ci" test ! -e "$state/run/tags/candidata-ci"

# --- Falla después de pasar el tráfico: regresa a la revisión anterior ----------------------
echo ok >"$GCLOUD_STUB_DIR/ready.d/$candidate_host"
echo DATABASE_UNAVAILABLE >"$GCLOUD_STUB_DIR/ready.d/$service_host"
reset_logs
if out="$(run_deploy "$image_base@$digest_c" 2>&1)"; then fail "falla tras pasar el tráfico"; else pass "falla tras pasar el tráfico"; fi
check "regresa el tráfico a la revisión anterior" called "update-traffic loyvanta-api --project loyvanta-prueba --region us-east4 --to-revisions $before=100"
check "el tráfico vuelve a la revisión anterior" test "$(serving)" == "$before"
check "explica que se regresó el tráfico" contains "se regresó el tráfico a $before" "$out"
check "tras regresar el tráfico no queda la etiqueta candidata-ci" test ! -e "$state/run/tags/candidata-ci"
rm -f "$GCLOUD_STUB_DIR/ready.d/$service_host"

# --- Cloud Run no aplica el cambio de tráfico: no se da por desplegado ---------------------
touch "$state/run/ignore-to-revisions"
reset_logs
if out="$(run_deploy "$image_base@$digest_c" 2>&1)"; then fail "si Cloud Run no muestra el tráfico en la candidata, falla"; else pass "si Cloud Run no muestra el tráfico en la candidata, falla"; fi
check "lo explica y regresa a la revisión anterior" contains "Cloud Run no muestra el 100 % en" "$out"
check "el tráfico sigue en la revisión anterior" test "$(serving)" == "$before"

# --- Reversión a mano (Administrar tráfico) y nuevo despliegue ---------------------------
reset_logs
run_deploy "$image_base@$digest_c" >/dev/null 2>&1 || fail "despliegue antes de revertir"
promoted="$(serving)"
PATH="$stub_path:$PATH" gcloud run services update-traffic loyvanta-api --project loyvanta-prueba --region us-east4 --to-revisions "$before=100" --quiet
check "reversión a mano: la revisión del flujo queda sin tráfico" test "$(cat "$state/run/latest")" == "$promoted" -a "$(serving)" == "$before"
reset_logs
out="$(run_deploy "$image_base@$digest_a" 2>&1)" || { fail "después de revertir a mano se puede volver a desplegar"; printf '%s\n' "$out"; }
check "después de revertir a mano despliega y pasa el tráfico" bash -c '[[ "$(cat "$1")" =~ ^loyvanta-api-ci- && "$(cat "$1")" != "$2" ]]' _ "$state/run/serving" "$promoted"

# --- Tráfico repartido o revisión sin tráfico desconocida: no despliega ---------------------
echo '[{"revisionName": "loyvanta-api-00001", "percent": 50}, {"revisionName": "loyvanta-api-00002", "percent": 50}]' >"$state/run/split"
reset_logs
if out="$(run_deploy "$image_base@$digest_c" 2>&1)"; then fail "con tráfico repartido no despliega"; else pass "con tráfico repartido no despliega"; fi
check "con tráfico repartido no llama a run deploy" not_called "^run deploy"
check "explica el tráfico repartido" contains "repartido" "$out"
rm -f "$state/run/split"

PATH="$stub_path:$PATH" gcloud run deploy loyvanta-api --project loyvanta-prueba --region us-east4 --image "$image_base@$digest_c" --no-traffic --quiet 2>/dev/null
reset_logs
if out="$(run_deploy "$image_base@$digest_c" 2>&1)"; then fail "con una revisión sin tráfico ajena no despliega"; else pass "con una revisión sin tráfico ajena no despliega"; fi
check "revisión ajena: no llama a run deploy" not_called "^run deploy"
check "revisión ajena: lo explica" contains "no la creó el despliegue automático" "$out"

# --- Candidata pendiente de setup.sh (contraseña nueva sin confirmar): no hereda su configuración
use_stub_dir deploy-setup
install_service
run_in_stub "$setup" loyvanta-prueba us-east4 --rotate db >/dev/null 2>&1 || fail "setup.sh --rotate db"
echo fail >"$GCLOUD_STUB_DIR/ready"
run_in_stub "$setup" loyvanta-prueba us-east4 --confirm-db-applied >/dev/null 2>&1 && fail "la candidata de setup.sh debía fallar"
rm "$GCLOUD_STUB_DIR/ready"
before="$(serving)"
reset_logs
if out="$(run_deploy "$image_base@$digest_a" 2>&1)"; then fail "con candidata de setup.sh pendiente no despliega"; else pass "con candidata de setup.sh pendiente no despliega"; fi
check "candidata de setup.sh: no llama a run deploy" not_called "^run deploy"
check "candidata de setup.sh: indica terminar con --confirm-db-applied" contains "setup.sh --confirm-db-applied" "$out"
check "candidata de setup.sh: el tráfico no cambia" test "$(serving)" == "$before"

# --- Validación de argumentos --------------------------------------------------------------
for bad in "$image_base:latest" "us-east4-docker.pkg.dev/otro-proyecto/loyvanta/loyvanta-api@$digest_a" \
    "$image_base@sha256:corto" "$image_base@$digest_a --allow-unauthenticated"; do
  reset_logs
  if run_deploy "$bad" >/dev/null 2>&1; then fail "rechaza la imagen $bad"; else pass "rechaza la imagen $bad"; fi
  check "imagen inválida: no llama a gcloud ($bad)" test ! -s "$GCLOUD_STUB_DIR/calls.log"
done

# --- deploy-api.sh nunca toca secretos ----------------------------------------------------
check "deploy-api.sh no llama a Secret Manager" bash -c '! grep -q "^secrets" "$1"' _ "$tmp/deploy/calls.log"
for file in "$tmp"/deploy/store/*; do
  value="$(cat "$file")"
  not_in "$value" "$deploy_out" || fail "un secreto aparece en la salida de deploy-api.sh"
done
pass "ningún secreto en la salida de deploy-api.sh"

if command -v shellcheck >/dev/null; then
  check "shellcheck" shellcheck -x "$github" "$deploy" "$here/test-github-deploy.sh" "$here/stub/gcloud" "$here/stub/curl"
else
  printf 'skip shellcheck (no instalado)\n'
fi

if (( failures > 0 )); then printf '\n%d prueba(s) fallaron\n' "$failures"; exit 1; fi
printf '\nTodas las pruebas de setup-github-deploy.sh y deploy-api.sh pasaron\n'
