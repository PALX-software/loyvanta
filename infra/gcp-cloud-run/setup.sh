#!/usr/bin/env bash
# Prepara y despliega la API de Loyvanta (server/) en Google Cloud Run.
#
# Uso (en Cloud Shell, desde un checkout del repositorio):
#   bash infra/gcp-cloud-run/setup.sh PROJECT_ID [REGION] [opciones]   (ver --help)
#
# - REGION por omisión: us-east4 (Virginia, cerca del pooler de Supabase en us-east-1).
# - Idempotente: se puede correr las veces que haga falta. Los secretos que ya existen no se
#   regeneran salvo con --rotate.
# - Nunca imprime ni escribe a disco la contraseña de la base, DATABASE_URL, JWT_SECRET,
#   LEAD_IP_HASH_KEY ni TOTP_ENCRYPTION_KEY: viajan por stdin a Secret Manager. Lo único que imprime es el
#   verificador SCRAM-SHA-256 de la contraseña nueva, que no sirve para iniciar sesión.
# - Contraseña de base nueva (primera instalación o --rotate db): su versión del secreto queda
#   «pendiente» (anotación loyvanta-db-pending) y el script se detiene. Después de que el
#   operador aplique el verificador, se corre de inmediato con --confirm-db-applied: despliega
#   una revisión candidata sin tráfico, comprueba /ready y solo entonces le pasa el tráfico y
#   marca la versión como confirmada (anotación loyvanta-db-confirmed).
# - Con el servicio ya creado, todo despliegue (no solo el de una contraseña nueva) es una
#   revisión candidata sin tráfico (--no-traffic --tag candidata): solo recibe usuarios cuando
#   su /ready responde {"ok":true} (conexión a la base y todas sus migraciones aplicadas). Si
#   falla, el tráfico no se mueve y la etiqueta se quita.
set -euo pipefail

readonly SERVICE="loyvanta-api"
readonly AR_REPOSITORY="loyvanta"
readonly RUNTIME_SA_NAME="loyvanta-api"
readonly BUILD_SA_NAME="loyvanta-build"
readonly SECRET_DB="loyvanta-database-url"
readonly SECRET_JWT="loyvanta-jwt-secret"
readonly SECRET_LEAD="loyvanta-lead-ip-hash-key"
# Cifra el segundo factor (TOTP) de la superadministración. No se rota con --rotate: una llave
# nueva obliga a que cada superadministrador vuelva a configurar su TOTP.
readonly SECRET_TOTP="loyvanta-totp-key"
readonly ANNOTATION_PENDING="loyvanta-db-pending"
readonly ANNOTATION_CONFIRMED="loyvanta-db-confirmed"
readonly CANDIDATE_TAG="candidata"
readonly DEFAULT_CLIENT_URL="https://loyvanta.zeqhora.com"
# Proyecto Supabase dedicado de Loyvanta (pooler de sesión, puerto 5432).
readonly DB_HOST="${LOYVANTA_DB_HOST:-aws-2-us-east-1.pooler.supabase.com}"
readonly DB_PORT="5432"
readonly DB_USER="${LOYVANTA_DB_USER:-loyvanta_api.edagpnwgzstcjnlcgllv}"
readonly DB_NAME="postgres"
# loyvanta_api tiene CONNECTION LIMIT 5. Una instancia × 2 conexiones = 2; durante un
# despliegue conviven por un momento la revisión anterior y la nueva: 4 ≤ 5.
readonly MAX_INSTANCES=1
readonly CONNECTION_LIMIT=2
readonly POOL_TIMEOUT_S=10
readonly IMAGES_TO_KEEP=3
readonly REPO_URL="${LOYVANTA_REPO_URL:-https://github.com/PALX-software/loyvanta}"
readonly READY_ATTEMPTS="${LOYVANTA_READY_ATTEMPTS:-12}"
readonly READY_DELAY_S="${LOYVANTA_READY_DELAY_S:-5}"

log() { printf '%s\n' "$*" >&2; }
die() { log "ERROR: $*"; exit 1; }

usage() {
  cat >&2 <<'EOF'
Uso: bash infra/gcp-cloud-run/setup.sh PROJECT_ID [REGION] [opciones]

  PROJECT_ID             ID del proyecto de Google Cloud (p. ej. loyvanta-prod).
  REGION                 Región de Cloud Run (por omisión us-east4).

Opciones:
  --confirm-db-applied   El operador ya aplicó el verificador de la contraseña pendiente:
                         desplegar con ella (revisión candidata, /ready y luego tráfico).
  --rotate QUÉ           Genera un valor nuevo aunque el secreto ya exista.
                         QUÉ: db (contraseña de la base), jwt (cierra todas las sesiones),
                         lead-ip, all (todas menos la llave TOTP, que nunca se
                         regenera aquí).
  --secrets-only         Solo prepara APIs, secretos y cuentas de servicio; no despliega.
  -h, --help             Muestra esta ayuda.

Variables opcionales:
  LOYVANTA_CLIENT_URL    Origen HTTPS de la web (por omisión https://loyvanta.zeqhora.com).
                         Si el servicio ya tiene otro CLIENT_URL, solo se cambia cuando se
                         define esta variable.
EOF
}

# --- Generadores (los valores solo viven en variables del shell) ----------------------

# Contraseña de la base: 48 caracteres hexadecimales (192 bits). Solo [0-9a-f], así que no
# necesita codificarse dentro de la URL.
generate_db_password() {
  local value
  value="$(openssl rand -hex 24)"
  [[ "$value" =~ ^[0-9a-f]{48}$ ]] || die "openssl no generó la contraseña esperada"
  printf '%s' "$value"
}

# JWT_SECRET: 64 caracteres base64 (384 bits); la API exige al menos 32.
generate_jwt_secret() {
  local value
  value="$(openssl rand -base64 48 | tr -d '\n')"
  (( ${#value} >= 48 )) || die "openssl no generó JWT_SECRET"
  printf '%s' "$value"
}

# LEAD_IP_HASH_KEY: 44 caracteres base64 (256 bits).
generate_lead_key() {
  local value
  value="$(openssl rand -base64 32 | tr -d '\n')"
  (( ${#value} >= 40 )) || die "openssl no generó LEAD_IP_HASH_KEY"
  printf '%s' "$value"
}

# TOTP_ENCRYPTION_KEY: 64 caracteres base64 (384 bits); la API exige al menos 32.
generate_totp_key() {
  local value
  value="$(openssl rand -base64 48 | tr -d '\n')"
  (( ${#value} >= 48 )) || die "openssl no generó TOTP_ENCRYPTION_KEY"
  printf '%s' "$value"
}

# DATABASE_URL completa a partir de la contraseña (argumento 1).
build_database_url() {
  local password="$1"
  printf 'postgresql://%s:%s@%s:%s/%s?sslmode=require&schema=loyvanta&connection_limit=%s&pool_timeout=%s' \
    "$DB_USER" "$password" "$DB_HOST" "$DB_PORT" "$DB_NAME" "$CONNECTION_LIMIT" "$POOL_TIMEOUT_S"
}

# Verificador SCRAM-SHA-256 en el formato de pg_authid. La contraseña llega por stdin (nunca
# en argv). Argumento opcional: sal en base64 (solo para pruebas; por omisión, 16 bytes
# aleatorios). La contraseña es ASCII, así que SASLprep no la modifica.
# shellcheck disable=SC2120  # la sal es opcional
scram_verifier() {
  python3 -I -c '
import base64, hashlib, hmac, os, sys
password = sys.stdin.buffer.read()
if not password:
    sys.exit("contraseña vacía")
salt = base64.b64decode(sys.argv[1], validate=True) if len(sys.argv) > 1 else os.urandom(16)
iterations = 4096
salted = hashlib.pbkdf2_hmac("sha256", password, salt, iterations)
client_key = hmac.new(salted, b"Client Key", hashlib.sha256).digest()
stored_key = hashlib.sha256(client_key).digest()
server_key = hmac.new(salted, b"Server Key", hashlib.sha256).digest()
b64 = lambda raw: base64.b64encode(raw).decode("ascii")
print(f"SCRAM-SHA-256${iterations}:{b64(salt)}${b64(stored_key)}:{b64(server_key)}")
' "$@"
}

# Lee un dato de la salida JSON de gcloud (stdin). Modos: annotation CLAVE | env NOMBRE |
# tagurl ETIQUETA. Imprime vacío si no existe.
json_field() {
  python3 -I -c '
import json, sys
mode, key = sys.argv[1], sys.argv[2]
data = json.load(sys.stdin) or {}
if mode == "annotation":
    print(str((data.get("annotations") or {}).get(key, "")))
elif mode == "env":
    containers = (((data.get("spec") or {}).get("template") or {}).get("spec") or {}).get("containers") or [{}]
    print(next((e.get("value", "") for e in containers[0].get("env") or [] if e.get("name") == key), ""))
elif mode == "tagurl":
    print(next((t.get("url", "") for t in (data.get("status") or {}).get("traffic") or [] if t.get("tag") == key), ""))
else:
    sys.exit("modo desconocido")
' "$@"
}

# Reintenta un comando (cuentas recién creadas tardan en ser visibles para IAM).
retry() {
  local attempt
  for attempt in 1 2 3 4 5; do
    if "$@" >/dev/null 2>&1; then return 0; fi
    (( attempt == 5 )) && return 1
    sleep "${LOYVANTA_RETRY_DELAY_S:-5}"
  done
}

# --- Secret Manager ---------------------------------------------------------------------

secret_exists() {
  gcloud secrets describe "$1" --project "$PROJECT_ID" --format='value(name)' >/dev/null 2>&1
}

# Número de la versión habilitada más reciente; vacío si no hay ninguna. Si gcloud falla,
# se detiene: nunca se toma un error por «sin versiones» (eso regeneraría secretos).
latest_enabled_version() {
  local name
  if ! name="$(gcloud secrets versions list "$1" --project "$PROJECT_ID" \
      --filter='state:ENABLED' --sort-by='~createTime' --limit=1 --format='value(name)')"; then
    die "no se pudieron listar las versiones de $1; no se cambió nada"
  fi
  printf '%s' "${name##*/}"
}

db_annotation() {
  local json
  json="$(gcloud secrets describe "$SECRET_DB" --project "$PROJECT_ID" --format=json)" \
    || die "no se pudo leer $SECRET_DB"
  printf '%s' "$json" | json_field annotation "$1"
}

set_db_annotation() {
  gcloud secrets update "$SECRET_DB" --project "$PROJECT_ID" \
    --update-annotations="$1=$2" >/dev/null || die "no se pudo anotar $SECRET_DB ($1=$2)"
}

ensure_secret() {
  if ! secret_exists "$1"; then
    log "Creando el secreto $1"
    gcloud secrets create "$1" --project "$PROJECT_ID" --replication-policy=automatic \
      --labels=app=loyvanta >/dev/null
  fi
}

# Agrega una versión con el valor recibido por stdin (nunca como argumento ni archivo) e
# imprime el número de la versión creada.
add_secret_version_from_stdin() {
  local name
  name="$(gcloud secrets versions add "$1" --project "$PROJECT_ID" --data-file=- --format='value(name)')"
  printf '%s' "${name##*/}"
}

# ¿Hay que generar este secreto? Sí si no tiene versiones o si se pidió rotarlo.
# Nota: las funciones que terminan con die dentro de $(...) solo salen de la subshell; por eso
# cada asignación lleva `|| exit 1` (set -e no aplica dentro de condiciones como esta).
needs_value() {
  local secret="$1" key="$2" latest
  [[ "$ROTATE" == "all" || "$ROTATE" == "$key" ]] && return 0
  latest="$(latest_enabled_version "$secret")" || exit 1
  [[ -z "$latest" ]]
}

print_verifier_instructions() {
  cat <<EOF

================ Contraseña nueva de la base de datos ================
La contraseña quedó guardada en Secret Manager ($SECRET_DB, versión $1, pendiente)
y no se muestra. El operador de Supabase debe ejecutar esta línea en el SQL Editor del
proyecto Loyvanta (como administrador):

ALTER ROLE loyvanta_api PASSWORD '$2';

El verificador es un hash salado (SCRAM-SHA-256): PostgreSQL lo usa para comprobar la
contraseña, pero con él no se puede iniciar sesión ni recuperar la contraseña. Aun así,
compártelo solo con el operador. No se puede volver a mostrar: si se pierde antes de
aplicarlo, corre el script con --rotate db para generar otra contraseña.
=====================================================================
EOF
}

# Contraseña de la base. Calcula el verificador antes de guardar y lo imprime en cuanto la
# versión queda guardada, antes de cualquier otro paso. Deja NEW_DB_VERSION con la versión.
prepare_db_secret() {
  NEW_DB_VERSION=""
  if ! needs_value "$SECRET_DB" db; then
    log "$SECRET_DB ya tiene valor; no se regenera (usa --rotate db para cambiarlo)."
    return
  fi
  local password verifier version
  password="$(generate_db_password)"
  # shellcheck disable=SC2119  # sal aleatoria
  verifier="$(printf '%s' "$password" | scram_verifier)"
  version="$(build_database_url "$password" | add_secret_version_from_stdin "$SECRET_DB")" \
    || die "no se pudo guardar $SECRET_DB"
  password=""
  [[ -n "$version" ]] || { version="$(latest_enabled_version "$SECRET_DB")" || exit 1; }
  [[ "$version" =~ ^[0-9]+$ ]] || die "Secret Manager no devolvió el número de versión de $SECRET_DB"
  print_verifier_instructions "$version" "$verifier"
  set_db_annotation "$ANNOTATION_PENDING" "$version"
  NEW_DB_VERSION="$version"
}

prepare_other_secrets() {
  if needs_value "$SECRET_JWT" jwt; then
    generate_jwt_secret | add_secret_version_from_stdin "$SECRET_JWT" >/dev/null
    log "Nueva versión de $SECRET_JWT guardada en Secret Manager."
  else
    log "$SECRET_JWT ya tiene valor; no se regenera (usa --rotate jwt para cambiarlo)."
  fi
  if needs_value "$SECRET_LEAD" lead-ip; then
    generate_lead_key | add_secret_version_from_stdin "$SECRET_LEAD" >/dev/null
    log "Nueva versión de $SECRET_LEAD guardada en Secret Manager."
  else
    log "$SECRET_LEAD ya tiene valor; no se regenera (usa --rotate lead-ip para cambiarlo)."
  fi
  # Solo si no tiene ninguna versión: ni --rotate all la regenera (ver SECRET_TOTP).
  local totp_latest
  totp_latest="$(latest_enabled_version "$SECRET_TOTP")" || exit 1
  if [[ -z "$totp_latest" ]]; then
    generate_totp_key | add_secret_version_from_stdin "$SECRET_TOTP" >/dev/null
    log "Nueva versión de $SECRET_TOTP guardada en Secret Manager."
  else
    log "$SECRET_TOTP ya tiene valor; no se regenera."
  fi
}

# Elige la versión de DATABASE_URL para desplegar. Deja DB_VERSION y DB_IS_NEW (true si es
# una versión aún no confirmada y hay que comprobarla antes de darle tráfico).
select_db_version() {
  local pending confirmed
  pending="$(db_annotation "$ANNOTATION_PENDING")" || exit 1
  confirmed="$(db_annotation "$ANNOTATION_CONFIRMED")" || exit 1
  # Secreto sin anotaciones (creado a mano o por una versión anterior del script): se trata
  # la última versión como pendiente.
  if [[ -z "$pending" && -z "$confirmed" ]]; then
    pending="$(latest_enabled_version "$SECRET_DB")" || exit 1
  fi
  DB_IS_NEW=false
  if [[ -n "$pending" && "$pending" != "$confirmed" ]]; then
    if [[ "$CONFIRM_DB_APPLIED" == true ]]; then
      DB_VERSION="$pending"; DB_IS_NEW=true
      log "Se desplegará la contraseña pendiente (versión $pending) en una revisión candidata."
    elif [[ -n "$confirmed" ]]; then
      DB_VERSION="$confirmed"
      log "Aviso: la versión $pending de $SECRET_DB está pendiente; se sigue usando la confirmada ($confirmed)."
      log "Cuando el operador aplique su verificador, corre el script con --confirm-db-applied."
    else
      die "aún no hay contraseña de base confirmada. Cuando el operador aplique el verificador, corre el script con --confirm-db-applied."
    fi
  else
    [[ "$CONFIRM_DB_APPLIED" == true ]] && log "No hay contraseña pendiente; --confirm-db-applied no cambia nada."
    DB_VERSION="$confirmed"
  fi
  [[ "$DB_VERSION" =~ ^[0-9]+$ ]] || die "versión de $SECRET_DB no válida: '$DB_VERSION'"
}

# --- Infraestructura --------------------------------------------------------------------

enable_apis() {
  log "Habilitando APIs (Cloud Run, Cloud Build, Secret Manager, Artifact Registry)…"
  gcloud services enable run.googleapis.com cloudbuild.googleapis.com \
    secretmanager.googleapis.com artifactregistry.googleapis.com --project "$PROJECT_ID" >/dev/null
}

ensure_service_account() { # nombre, descripción
  local email="$1@${PROJECT_ID}.iam.gserviceaccount.com"
  if ! gcloud iam service-accounts describe "$email" --project "$PROJECT_ID" >/dev/null 2>&1; then
    log "Creando la cuenta de servicio $1"
    gcloud iam service-accounts create "$1" --project "$PROJECT_ID" --display-name="$2" >/dev/null
  fi
}

ensure_runtime_service_account() {
  ensure_service_account "$RUNTIME_SA_NAME" "Loyvanta API (Cloud Run)"
  # Solo puede leer estos cuatro secretos; sin roles a nivel de proyecto.
  local secret
  for secret in "$SECRET_DB" "$SECRET_JWT" "$SECRET_LEAD" "$SECRET_TOTP"; do
    retry gcloud secrets add-iam-policy-binding "$secret" --project "$PROJECT_ID" \
      --member="serviceAccount:$RUNTIME_SA" --role=roles/secretmanager.secretAccessor \
      --condition=None || die "no se pudo dar acceso a $secret a la cuenta $RUNTIME_SA"
  done
}

# Cuenta dedicada para compilar (Cloud Build). Cloud Run Builder reúne lo que necesita una
# compilación desde código: leer las fuentes subidas a Cloud Storage, escribir la imagen en
# Artifact Registry y escribir registros. La cuenta de cómputo predeterminada no se toca.
ensure_build_service_account() {
  ensure_service_account "$BUILD_SA_NAME" "Loyvanta API (compilación)"
  retry gcloud projects add-iam-policy-binding "$PROJECT_ID" --member="serviceAccount:$BUILD_SA" \
    --role=roles/run.builder --condition=None || die "no se pudo dar Cloud Run Builder a $BUILD_SA"
}

ensure_artifact_repository() {
  if ! gcloud artifacts repositories describe "$AR_REPOSITORY" --project "$PROJECT_ID" \
      --location "$REGION" >/dev/null 2>&1; then
    log "Creando el repositorio de imágenes $AR_REPOSITORY en $REGION"
    gcloud artifacts repositories create "$AR_REPOSITORY" --project "$PROJECT_ID" \
      --location "$REGION" --repository-format=docker \
      --description="Imágenes de la API de Loyvanta" >/dev/null
  fi
  # Limpieza: conserva las últimas imágenes y borra el resto (cuota gratuita de ~0.5 GB).
  # También conserva siempre las etiquetas que marcan la imagen en servicio y la anterior
  # (las pone deploy-api.sh) y «latest» (la que compila este script): sin ellas, varias
  # candidatas fallidas seguidas podrían borrar la imagen en servicio y la revisión ya no
  # podría arrancar instancias nuevas. La política no es secreta; gcloud solo la acepta como
  # archivo.
  local policy
  policy="$(mktemp)"
  cat >"$policy" <<EOF
[
  {"name": "conservar-recientes", "action": {"type": "Keep"}, "mostRecentVersions": {"keepCount": $IMAGES_TO_KEEP}},
  {"name": "conservar-en-servicio", "action": {"type": "Keep"}, "condition": {"tagState": "tagged", "tagPrefixes": ["en-servicio", "anterior", "latest"]}},
  {"name": "borrar-anteriores", "action": {"type": "Delete"}, "condition": {"tagState": "any"}}
]
EOF
  if ! gcloud artifacts repositories set-cleanup-policies "$AR_REPOSITORY" --project "$PROJECT_ID" \
      --location "$REGION" --policy="$policy" --no-dry-run >/dev/null; then
    rm -f "$policy"
    die "no se pudo configurar la limpieza de $AR_REPOSITORY"
  fi
  rm -f "$policy"
}

service_exists() {
  local found
  found="$(gcloud run services list --project "$PROJECT_ID" --region "$REGION" \
    --filter="metadata.name=$SERVICE" --format='value(metadata.name)')" \
    || die "no se pudo consultar Cloud Run"
  [[ "$found" == "$SERVICE" ]]
}

service_json() {
  gcloud run services describe "$SERVICE" --project "$PROJECT_ID" --region "$REGION" --format=json \
    || die "no se pudo leer el servicio $SERVICE"
}

service_url() {
  local json
  json="$(service_json)" || exit 1
  printf '%s' "$json" | python3 -I -c 'import json,sys; print((json.load(sys.stdin).get("status") or {}).get("url",""))'
}

# Espera a que <url>/ready responda {"ok":true} (arranque en frío incluido). Deja en
# READY_CODE el último código de /ready (p. ej. MIGRATIONS_PENDING), vacío si no respondió.
wait_ready() {
  local url="$1" attempt body
  READY_CODE=""
  for (( attempt = 1; attempt <= READY_ATTEMPTS; attempt++ )); do
    body="$(curl -sS --max-time 10 "$url/ready" 2>/dev/null || true)"
    [[ "$body" == *'"ok":true'* ]] && return 0
    if [[ "$body" =~ \"code\":\"([A-Z_]+)\" ]]; then READY_CODE="${BASH_REMATCH[1]}"; else READY_CODE=""; fi
    (( attempt < READY_ATTEMPTS )) && sleep "$READY_DELAY_S"
  done
  return 1
}

# /ready también exige que la base tenga las migraciones de la imagen. Con estos códigos la
# contraseña sí funciona: lo que falta es aplicar migraciones o el permiso para leerlas.
# Argumento: cómo volver a intentarlo (p. ej. «vuelve a correr con --confirm-db-applied»).
explain_migrations_code() {
  case "$READY_CODE" in
    MIGRATIONS_PENDING)
      printf '\nLa API sí se conectó a la base, pero faltan migraciones que espera este código. Aplica las\n'
      printf 'pendientes con el rol postgres (archivo de infra/supabase/migrations-manual/) y %s.\n' "$1" ;;
    MIGRATIONS_UNREADABLE)
      printf '\nLa API sí se conectó a la base, pero no puede leer _prisma_migrations. Aplica\n'
      printf 'infra/supabase/migrations-manual/20261225000000_runtime_lee_migraciones.sql (rol postgres) y %s.\n' "$1" ;;
    *) return 1 ;;
  esac
}

# Quita la etiqueta de una candidata que no pasó /ready: su URL llega directo a esa revisión.
# No mueve tráfico.
drop_candidate_tag() {
  gcloud run services update-traffic "$SERVICE" --project "$PROJECT_ID" --region "$REGION" \
    --remove-tags "$CANDIDATE_TAG" --quiet >/dev/null 2>&1 \
    || log "Aviso: no se pudo quitar la etiqueta $CANDIDATE_TAG; quítala con: gcloud run services update-traffic $SERVICE --project $PROJECT_ID --region $REGION --remove-tags $CANDIDATE_TAG"
}

deploy() {
  select_db_version
  local v_jwt v_lead v_totp exists=false current_client="" client_url="" env_vars
  v_jwt="$(latest_enabled_version "$SECRET_JWT")" || exit 1
  v_lead="$(latest_enabled_version "$SECRET_LEAD")" || exit 1
  v_totp="$(latest_enabled_version "$SECRET_TOTP")" || exit 1
  [[ -n "$v_jwt" && -n "$v_lead" && -n "$v_totp" ]] || die "faltan versiones habilitadas de los secretos"

  if service_exists; then
    exists=true
    current_client="$(service_json | json_field env CLIENT_URL)" || exit 1
  fi
  if [[ -n "${LOYVANTA_CLIENT_URL:-}" ]]; then
    client_url="$LOYVANTA_CLIENT_URL"
  elif [[ -n "$current_client" ]]; then
    [[ "$current_client" != "$DEFAULT_CLIENT_URL" ]] && \
      log "Se conserva CLIENT_URL=$current_client (define LOYVANTA_CLIENT_URL para cambiarlo)."
  else
    client_url="$DEFAULT_CLIENT_URL"
  fi
  if [[ -n "$client_url" ]]; then
    [[ "$client_url" =~ ^https://[a-z0-9.-]+(:[0-9]+)?$ ]] \
      || die "LOYVANTA_CLIENT_URL debe ser un origen HTTPS sin ruta ni barra final"
  fi
  env_vars="NODE_ENV=production,IMAGE_STORAGE=disabled${client_url:+,CLIENT_URL=$client_url}"

  # Versiones fijas (no «latest»): una rotación no afecta a la revisión en servicio hasta el
  # siguiente despliegue. --update-* conserva los secretos y variables agregados después
  # (Mercado Pago, Stripe, CORS_ALLOWED_ORIGINS…).
  local args=(
    run deploy "$SERVICE" --project "$PROJECT_ID" --region "$REGION"
    --source "$REPO_ROOT/server"
    --image "${REGION}-docker.pkg.dev/${PROJECT_ID}/${AR_REPOSITORY}/${SERVICE}"
    --build-service-account "projects/${PROJECT_ID}/serviceAccounts/${BUILD_SA}"
    --service-account "$RUNTIME_SA"
    --allow-unauthenticated
    --min-instances 0 --max-instances "$MAX_INSTANCES"
    --concurrency 40 --cpu 1 --memory 512Mi --timeout 60 --port 8080
    --cpu-throttling --cpu-boost
    --update-secrets "DATABASE_URL=${SECRET_DB}:${DB_VERSION},JWT_SECRET=${SECRET_JWT}:${v_jwt},LEAD_IP_HASH_KEY=${SECRET_LEAD}:${v_lead},TOTP_ENCRYPTION_KEY=${SECRET_TOTP}:${v_totp}"
    --update-env-vars "$env_vars"
    --labels app=loyvanta
    --quiet
  )

  log "Compilando server/Dockerfile con Cloud Build y desplegando $SERVICE en $REGION…"
  local url
  if [[ "$exists" == true ]]; then
    # Servicio existente: siempre una revisión candidata sin tráfico; los usuarios siguen en la
    # anterior hasta que /ready de la candidata responda (conexión a la base y migraciones).
    gcloud "${args[@]}" --no-traffic --tag "$CANDIDATE_TAG"
    local candidate_url
    candidate_url="$(service_json | json_field tagurl "$CANDIDATE_TAG")" || exit 1
    [[ -n "$candidate_url" ]] || die "no se encontró la URL de la revisión candidata"
    log "Comprobando $candidate_url/ready (conexión a la base y migraciones)…"
    if ! wait_ready "$candidate_url"; then
      drop_candidate_tag
      if [[ "$DB_IS_NEW" == true ]]; then
        if explain_migrations_code "vuelve a correr con --confirm-db-applied"; then
          printf 'El tráfico sigue en la revisión anterior; la versión %s de la contraseña sigue pendiente.\n' "$DB_VERSION"
          exit 1
        fi
        cat <<EOF

La revisión candidata NO pudo conectarse a la base ($candidate_url/ready).
El tráfico sigue en la revisión anterior, que usa la contraseña confirmada; la nueva
versión ($DB_VERSION) sigue pendiente. Causas probables: el operador no aplicó el
verificador, lo aplicó con otro texto o se aplicó el de otra corrida.
- Si el verificador ya se aplicó, la revisión en servicio pronto dejará de poder abrir
  conexiones nuevas: revisa el ALTER ROLE con el operador y vuelve a correr con
  --confirm-db-applied.
- Si el verificador se perdió, corre con --rotate db para generar otro.
EOF
        exit 1
      fi
      if explain_migrations_code "vuelve a correr el script"; then
        printf 'El tráfico sigue en la revisión anterior.\n'
        exit 1
      fi
      printf '\nLa revisión nueva no respondió bien en %s/ready (%s). El tráfico sigue en la\n' "$candidate_url" "${READY_CODE:-sin respuesta}"
      printf 'revisión anterior. Revisa sus registros en Cloud Logging y vuelve a correr el script.\n'
      exit 1
    fi
    gcloud run services update-traffic "$SERVICE" --project "$PROJECT_ID" --region "$REGION" \
      --remove-tags "$CANDIDATE_TAG" --to-latest --quiet >/dev/null
    if [[ "$DB_IS_NEW" == true ]]; then
      set_db_annotation "$ANNOTATION_CONFIRMED" "$DB_VERSION"
      log "La versión $DB_VERSION de $SECRET_DB quedó confirmada y recibe el tráfico."
    fi
  else
    # Servicio nuevo (primera instalación): todavía no hay usuarios. Cloud Run no admite
    # --no-traffic al crear un servicio.
    gcloud "${args[@]}"
    url="$(service_url)" || exit 1
    log "Comprobando $url/ready (conexión a la base y migraciones)…"
    if ! wait_ready "$url"; then
      if [[ "$DB_IS_NEW" == true ]]; then
        if explain_migrations_code "vuelve a correr con --confirm-db-applied"; then
          printf 'La versión %s de la contraseña sigue pendiente.\n' "$DB_VERSION"
          exit 1
        fi
        printf '\nLa API no pudo conectarse a la base (%s/ready). La versión %s sigue pendiente.\n' "$url" "$DB_VERSION"
        printf 'Revisa con el operador que el ALTER ROLE se aplicó tal cual y vuelve a correr con --confirm-db-applied\n'
        printf '(o con --rotate db si el verificador se perdió).\n'
        exit 1
      fi
      explain_migrations_code "vuelve a correr el script" \
        || printf '\nLa API no respondió bien en %s/ready (%s).\n' "$url" "${READY_CODE:-sin respuesta}"
      exit 1
    fi
    if [[ "$DB_IS_NEW" == true ]]; then
      set_db_annotation "$ANNOTATION_CONFIRMED" "$DB_VERSION"
      log "La versión $DB_VERSION de $SECRET_DB quedó confirmada."
    fi
  fi

  url="$(service_url)" || exit 1
  printf '\nAPI desplegada en: %s\n' "$url"
  printf 'Comprobación:\n  curl -fsS %s/health   # proceso: {"ok":true,"imageUploads":false}\n' "$url"
  printf '  curl -fsS %s/ready    # base y migraciones: {"ok":true}\n' "$url"
}

# --- Checkout del repositorio -----------------------------------------------------------

locate_repo_root() {
  local script_dir candidate
  script_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
  for candidate in "$script_dir/../.." "$PWD"; do
    if [[ -f "$candidate/server/Dockerfile" && -f "$candidate/server/.gcloudignore" ]]; then
      (cd "$candidate" && pwd)
      return
    fi
  done
  # Sin checkout: se clona una vez en ~/loyvanta (repositorio privado: Cloud Shell pide el
  # usuario de GitHub y un token personal con acceso de lectura).
  candidate="$HOME/loyvanta"
  if [[ ! -f "$candidate/server/Dockerfile" ]]; then
    log "No se encontró un checkout; clonando $REPO_URL en $candidate"
    git clone --depth 1 "$REPO_URL" "$candidate" >&2
  fi
  (cd "$candidate" && pwd)
}

# --- Principal ----------------------------------------------------------------------------

main() {
  PROJECT_ID=""
  REGION="us-east4"
  ROTATE=""
  CONFIRM_DB_APPLIED=false
  local secrets_only=false positional=()
  while (( $# > 0 )); do
    case "$1" in
      -h|--help) usage; exit 0 ;;
      --rotate) [[ $# -ge 2 ]] || die "--rotate necesita db, jwt, lead-ip o all"; ROTATE="$2"; shift 2 ;;
      --rotate=*) ROTATE="${1#--rotate=}"; shift ;;
      --confirm-db-applied) CONFIRM_DB_APPLIED=true; shift ;;
      --secrets-only) secrets_only=true; shift ;;
      -*) usage; die "opción desconocida: $1" ;;
      *) positional+=("$1"); shift ;;
    esac
  done
  (( ${#positional[@]} >= 1 && ${#positional[@]} <= 2 )) || { usage; exit 2; }
  PROJECT_ID="${positional[0]}"
  [[ ${#positional[@]} -eq 2 ]] && REGION="${positional[1]}"
  [[ "$PROJECT_ID" =~ ^[a-z][a-z0-9-]{4,28}[a-z0-9]$ ]] || die "PROJECT_ID no válido: $PROJECT_ID"
  [[ "$REGION" =~ ^[a-z]+-[a-z]+[0-9]+$ ]] || die "REGION no válida: $REGION"
  case "$ROTATE" in ""|db|jwt|lead-ip|all) ;; *) die "--rotate necesita db, jwt, lead-ip o all" ;; esac
  if [[ "$CONFIRM_DB_APPLIED" == true && ( "$ROTATE" == db || "$ROTATE" == all ) ]]; then
    die "--confirm-db-applied no se combina con --rotate db: primero se aplica el verificador nuevo"
  fi
  local tool
  for tool in gcloud openssl python3 curl; do
    command -v "$tool" >/dev/null || die "falta $tool (usa Cloud Shell)"
  done

  RUNTIME_SA="${RUNTIME_SA_NAME}@${PROJECT_ID}.iam.gserviceaccount.com"
  BUILD_SA="${BUILD_SA_NAME}@${PROJECT_ID}.iam.gserviceaccount.com"
  REPO_ROOT="$(locate_repo_root)"
  log "Proyecto: $PROJECT_ID · Región: $REGION · Código: $REPO_ROOT/server"

  enable_apis
  local secret
  for secret in "$SECRET_DB" "$SECRET_JWT" "$SECRET_LEAD" "$SECRET_TOTP"; do ensure_secret "$secret"; done
  prepare_db_secret
  prepare_other_secrets
  ensure_runtime_service_account

  if [[ -n "$NEW_DB_VERSION" ]]; then
    printf '\nSiguiente paso: en cuanto el operador confirme que aplicó el verificador, corre de inmediato:\n'
    printf '  bash infra/gcp-cloud-run/setup.sh %s %s --confirm-db-applied\n' "$PROJECT_ID" "$REGION"
    printf 'Mientras tanto, la revisión en servicio (si existe) sigue con la contraseña confirmada.\n'
    return 0
  fi
  if [[ "$secrets_only" == true ]]; then
    log "Secretos y cuenta de servicio listos (--secrets-only: no se despliega)."
    return 0
  fi

  ensure_artifact_repository
  ensure_build_service_account
  deploy
}

if [[ "${BASH_SOURCE[0]}" == "$0" ]]; then
  main "$@"
fi
