#!/usr/bin/env bash
# Prepara y despliega la API de Loyvanta (server/) en Google Cloud Run.
#
# Uso (en Cloud Shell, desde un checkout del repositorio):
#   bash infra/gcp-cloud-run/setup.sh PROJECT_ID [REGION] [--rotate db|jwt|lead-ip|all] [--secrets-only]
#
# - REGION por omisión: us-east4 (Virginia, cerca del pooler de Supabase en us-east-1).
# - Idempotente: se puede correr las veces que haga falta. Los secretos que ya existen no se
#   regeneran salvo con --rotate.
# - Nunca imprime ni escribe a disco la contraseña de la base, DATABASE_URL, JWT_SECRET ni
#   LEAD_IP_HASH_KEY: viajan por stdin a Secret Manager. Lo único que imprime es el
#   verificador SCRAM-SHA-256 de la contraseña nueva, que no sirve para iniciar sesión.
# - Si en esta corrida se genera una contraseña de base nueva, el script se detiene antes de
#   desplegar: primero el operador aplica el verificador en Supabase y después se vuelve a
#   correr el script para desplegar.
set -euo pipefail

readonly SERVICE="loyvanta-api"
readonly AR_REPOSITORY="loyvanta"
readonly RUNTIME_SA_NAME="loyvanta-api"
readonly SECRET_DB="loyvanta-database-url"
readonly SECRET_JWT="loyvanta-jwt-secret"
readonly SECRET_LEAD="loyvanta-lead-ip-hash-key"
readonly CLIENT_URL="https://loyvanta.zeqhora.com"
# Proyecto Supabase dedicado de Loyvanta (pooler de sesión, puerto 5432).
readonly DB_HOST="${LOYVANTA_DB_HOST:-aws-2-us-east-1.pooler.supabase.com}"
readonly DB_PORT="5432"
readonly DB_USER="${LOYVANTA_DB_USER:-loyvanta_api.vysrbcgyvezvoguwgbxb}"
readonly DB_NAME="postgres"
# 2 instancias como máximo × 2 conexiones = 4 ≤ CONNECTION LIMIT 5 de loyvanta_api.
readonly MAX_INSTANCES=2
readonly CONNECTION_LIMIT=2
readonly POOL_TIMEOUT_S=10
readonly REPO_URL="${LOYVANTA_REPO_URL:-https://github.com/PALX-software/loyvanta}"

log() { printf '%s\n' "$*" >&2; }
die() { log "ERROR: $*"; exit 1; }

usage() {
  cat >&2 <<'EOF'
Uso: bash infra/gcp-cloud-run/setup.sh PROJECT_ID [REGION] [opciones]

  PROJECT_ID          ID del proyecto de Google Cloud (p. ej. loyvanta-prod).
  REGION              Región de Cloud Run (por omisión us-east4).

Opciones:
  --rotate QUÉ        Genera un valor nuevo aunque el secreto ya exista.
                      QUÉ: db (contraseña de la base), jwt (cierra todas las sesiones),
                      lead-ip, all.
  --secrets-only      Solo prepara APIs, secretos y cuenta de servicio; no despliega.
  -h, --help          Muestra esta ayuda.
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

# --- Secret Manager ---------------------------------------------------------------------

secret_exists() {
  gcloud secrets describe "$1" --project "$PROJECT_ID" --format='value(name)' >/dev/null 2>&1
}

# Número de la versión habilitada más reciente, o vacío si no hay ninguna.
latest_enabled_version() {
  local name
  name="$(gcloud secrets versions list "$1" --project "$PROJECT_ID" \
    --filter='state:ENABLED' --sort-by='~createTime' --limit=1 --format='value(name)' 2>/dev/null || true)"
  printf '%s' "${name##*/}"
}

ensure_secret() {
  if ! secret_exists "$1"; then
    log "Creando el secreto $1"
    gcloud secrets create "$1" --project "$PROJECT_ID" --replication-policy=automatic \
      --labels=app=loyvanta >/dev/null
  fi
}

# Agrega una versión con el valor recibido por stdin (nunca como argumento ni archivo).
add_secret_version_from_stdin() {
  gcloud secrets versions add "$1" --project "$PROJECT_ID" --data-file=- >/dev/null
}

# ¿Hay que generar este secreto? Sí si no tiene versiones o si se pidió rotarlo.
needs_value() {
  local secret="$1" key="$2"
  [[ "$ROTATE" == "all" || "$ROTATE" == "$key" ]] && return 0
  [[ -z "$(latest_enabled_version "$secret")" ]]
}

# Genera los secretos que falten. Deja NEW_DB_VERIFIER con el verificador si se creó una
# contraseña de base nueva.
prepare_secrets() {
  local secret
  for secret in "$SECRET_DB" "$SECRET_JWT" "$SECRET_LEAD"; do ensure_secret "$secret"; done

  NEW_DB_VERIFIER=""
  if needs_value "$SECRET_DB" db; then
    local password
    password="$(generate_db_password)"
    build_database_url "$password" | add_secret_version_from_stdin "$SECRET_DB"
    # shellcheck disable=SC2119  # sal aleatoria
    NEW_DB_VERIFIER="$(printf '%s' "$password" | scram_verifier)"
    password=""
    log "Nueva versión de $SECRET_DB guardada en Secret Manager."
  else
    log "$SECRET_DB ya tiene valor; no se regenera (usa --rotate db para cambiarlo)."
  fi

  if needs_value "$SECRET_JWT" jwt; then
    generate_jwt_secret | add_secret_version_from_stdin "$SECRET_JWT"
    log "Nueva versión de $SECRET_JWT guardada en Secret Manager."
  else
    log "$SECRET_JWT ya tiene valor; no se regenera (usa --rotate jwt para cambiarlo)."
  fi

  if needs_value "$SECRET_LEAD" lead-ip; then
    generate_lead_key | add_secret_version_from_stdin "$SECRET_LEAD"
    log "Nueva versión de $SECRET_LEAD guardada en Secret Manager."
  else
    log "$SECRET_LEAD ya tiene valor; no se regenera (usa --rotate lead-ip para cambiarlo)."
  fi
}

# --- Infraestructura --------------------------------------------------------------------

enable_apis() {
  log "Habilitando APIs (Cloud Run, Cloud Build, Secret Manager, Artifact Registry)…"
  gcloud services enable run.googleapis.com cloudbuild.googleapis.com \
    secretmanager.googleapis.com artifactregistry.googleapis.com --project "$PROJECT_ID" >/dev/null
}

ensure_runtime_service_account() {
  if ! gcloud iam service-accounts describe "$RUNTIME_SA" --project "$PROJECT_ID" >/dev/null 2>&1; then
    log "Creando la cuenta de servicio $RUNTIME_SA_NAME"
    gcloud iam service-accounts create "$RUNTIME_SA_NAME" --project "$PROJECT_ID" \
      --display-name="Loyvanta API (Cloud Run)" >/dev/null
  fi
  # Solo puede leer estos tres secretos; sin roles a nivel de proyecto.
  local secret attempt
  for secret in "$SECRET_DB" "$SECRET_JWT" "$SECRET_LEAD"; do
    for attempt in 1 2 3 4 5; do
      # Una cuenta recién creada puede tardar unos segundos en ser visible para IAM.
      if gcloud secrets add-iam-policy-binding "$secret" --project "$PROJECT_ID" \
          --member="serviceAccount:$RUNTIME_SA" --role=roles/secretmanager.secretAccessor \
          --condition=None >/dev/null 2>&1; then
        break
      fi
      (( attempt == 5 )) && die "no se pudo dar acceso a $secret a la cuenta $RUNTIME_SA"
      sleep 5
    done
  done
}

ensure_artifact_repository() {
  if ! gcloud artifacts repositories describe "$AR_REPOSITORY" --project "$PROJECT_ID" \
      --location "$REGION" >/dev/null 2>&1; then
    log "Creando el repositorio de imágenes $AR_REPOSITORY en $REGION"
    gcloud artifacts repositories create "$AR_REPOSITORY" --project "$PROJECT_ID" \
      --location "$REGION" --repository-format=docker \
      --description="Imágenes de la API de Loyvanta" >/dev/null
  fi
}

# En proyectos nuevos la cuenta de cómputo predeterminada (la que usa Cloud Build para
# `run deploy --source`) ya no recibe permisos amplios; necesita Cloud Run Builder.
ensure_build_permissions() {
  local number compute_sa
  number="$(gcloud projects describe "$PROJECT_ID" --format='value(projectNumber)')"
  compute_sa="${number}-compute@developer.gserviceaccount.com"
  if gcloud iam service-accounts describe "$compute_sa" --project "$PROJECT_ID" >/dev/null 2>&1; then
    gcloud projects add-iam-policy-binding "$PROJECT_ID" --member="serviceAccount:$compute_sa" \
      --role=roles/run.builder --condition=None >/dev/null
  else
    log "Aviso: no existe $compute_sa; si la compilación falla por permisos, revisa la sección «Problemas comunes» del README."
  fi
}

deploy() {
  local v_db v_jwt v_lead
  v_db="$(latest_enabled_version "$SECRET_DB")"
  v_jwt="$(latest_enabled_version "$SECRET_JWT")"
  v_lead="$(latest_enabled_version "$SECRET_LEAD")"
  [[ -n "$v_db" && -n "$v_jwt" && -n "$v_lead" ]] || die "faltan versiones habilitadas de los secretos"

  log "Compilando server/Dockerfile con Cloud Build y desplegando $SERVICE en $REGION…"
  # Versiones fijas (no «latest»): una rotación no afecta a la revisión en servicio hasta el
  # siguiente despliegue. --update-* conserva los secretos y variables agregados después
  # (Mercado Pago, Stripe…).
  gcloud run deploy "$SERVICE" --project "$PROJECT_ID" --region "$REGION" \
    --source "$REPO_ROOT/server" \
    --image "${REGION}-docker.pkg.dev/${PROJECT_ID}/${AR_REPOSITORY}/${SERVICE}" \
    --service-account "$RUNTIME_SA" \
    --allow-unauthenticated \
    --min-instances 0 --max-instances "$MAX_INSTANCES" \
    --concurrency 40 --cpu 1 --memory 512Mi --timeout 60 --port 8080 \
    --cpu-throttling --cpu-boost \
    --update-secrets "DATABASE_URL=${SECRET_DB}:${v_db},JWT_SECRET=${SECRET_JWT}:${v_jwt},LEAD_IP_HASH_KEY=${SECRET_LEAD}:${v_lead}" \
    --update-env-vars "NODE_ENV=production,IMAGE_STORAGE=disabled,CLIENT_URL=${CLIENT_URL}" \
    --labels app=loyvanta \
    --quiet

  local url
  url="$(gcloud run services describe "$SERVICE" --project "$PROJECT_ID" --region "$REGION" \
    --format='value(status.url)')"
  printf '\nAPI desplegada en: %s\n' "$url"
  printf 'Comprobación:\n  curl -fsS %s/health   # proceso: {"ok":true,"imageUploads":false}\n' "$url"
  printf '  curl -fsS %s/ready    # conexión a PostgreSQL: {"ok":true}\n' "$url"
}

print_verifier_instructions() {
  cat <<EOF

================ Contraseña nueva de la base de datos ================
La contraseña quedó guardada en Secret Manager ($SECRET_DB) y no se muestra.
Pásale al operador de Supabase este verificador para que lo aplique en el proyecto de
Loyvanta (SQL Editor, como administrador):

ALTER ROLE loyvanta_api PASSWORD '$NEW_DB_VERIFIER';

El verificador es un hash salado (SCRAM-SHA-256): PostgreSQL lo usa para comprobar la
contraseña, pero con él no se puede iniciar sesión ni recuperar la contraseña. Aun así,
compártelo solo con el operador.
=====================================================================
EOF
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
  local secrets_only=false positional=()
  while (( $# > 0 )); do
    case "$1" in
      -h|--help) usage; exit 0 ;;
      --rotate) [[ $# -ge 2 ]] || die "--rotate necesita db, jwt, lead-ip o all"; ROTATE="$2"; shift 2 ;;
      --rotate=*) ROTATE="${1#--rotate=}"; shift ;;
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
  command -v gcloud >/dev/null || die "falta gcloud (usa Cloud Shell)"
  command -v openssl >/dev/null || die "falta openssl"
  command -v python3 >/dev/null || die "falta python3"

  RUNTIME_SA="${RUNTIME_SA_NAME}@${PROJECT_ID}.iam.gserviceaccount.com"
  REPO_ROOT="$(locate_repo_root)"
  log "Proyecto: $PROJECT_ID · Región: $REGION · Código: $REPO_ROOT/server"

  enable_apis
  prepare_secrets
  ensure_runtime_service_account

  if [[ -n "$NEW_DB_VERIFIER" ]]; then
    print_verifier_instructions
    printf '\nSiguiente paso: cuando el operador confirme que aplicó el verificador, vuelve a correr:\n'
    printf '  bash infra/gcp-cloud-run/setup.sh %s %s\n' "$PROJECT_ID" "$REGION"
    printf 'para desplegar la API con la contraseña nueva. La revisión actual (si existe) sigue\n'
    printf 'usando la versión anterior del secreto hasta ese despliegue.\n'
    return 0
  fi
  if [[ "$secrets_only" == true ]]; then
    log "Secretos y cuenta de servicio listos (--secrets-only: no se despliega)."
    return 0
  fi

  ensure_artifact_repository
  ensure_build_permissions
  deploy
}

if [[ "${BASH_SOURCE[0]}" == "$0" ]]; then
  main "$@"
fi
