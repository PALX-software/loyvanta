#!/usr/bin/env bash
# Prepara el despliegue automático de la API de Loyvanta desde GitHub Actions
# (.github/workflows/deploy-api.yml) con Workload Identity Federation: sin llaves JSON.
#
# Uso (una vez, en Cloud Shell, después de setup.sh):
#   bash infra/gcp-cloud-run/setup-github-deploy.sh PROJECT_ID [REGION] [opciones]   (ver --help)
#
# - Idempotente: se puede correr las veces que haga falta; deja el proveedor, la cuenta y los
#   permisos exactamente como se describen aquí (también quita accesos de federación que ya no
#   correspondan).
# - Crea un pool de identidades de carga de trabajo con un proveedor OIDC de GitHub que solo
#   acepta tokens del repositorio indicado, de la rama master, del environment «production» y
#   del flujo deploy-api.yml.
# - Crea la cuenta loyvanta-deployer, sin llaves y sin roles de proyecto, con permisos solo
#   sobre recursos concretos:
#     roles/run.developer               en el servicio de Cloud Run loyvanta-api
#     roles/iam.serviceAccountUser      en la cuenta de ejecución loyvanta-api@
#     roles/artifactregistry.writer     en el repositorio de imágenes loyvanta
#     roles/iam.workloadIdentityUser    (sobre la cuenta) solo para el repositorio de GitHub
#   La imagen se compila en GitHub Actions (docker build) y se sube a Artifact Registry: así no
#   hace falta Cloud Build, que pediría un rol de proyecto y actuar como la cuenta de build.
#   Nunca recibe acceso a Secret Manager: la revisión nueva conserva las referencias a los
#   secretos que dejó setup.sh, y quien los lee es la cuenta de ejecución.
# - No imprime nada secreto: al final muestra los valores (no secretos) que se configuran como
#   variables del repositorio en GitHub.
set -euo pipefail

readonly SERVICE="loyvanta-api"
readonly AR_REPOSITORY="loyvanta"
readonly RUNTIME_SA_NAME="loyvanta-api"
readonly DEPLOYER_SA_NAME="loyvanta-deployer"
readonly POOL_ID="github-actions"
readonly PROVIDER_ID="loyvanta-deploy"
readonly ISSUER="https://token.actions.githubusercontent.com"
readonly DEFAULT_REPOSITORY="PALX-software/loyvanta"
readonly BRANCH_REF="refs/heads/master"
readonly ENVIRONMENT="production"
readonly WORKFLOW_FILE=".github/workflows/deploy-api.yml"
readonly ATTRIBUTE_MAPPING="google.subject=assertion.sub,attribute.repository=assertion.repository,attribute.repository_id=assertion.repository_id,attribute.ref=assertion.ref,attribute.environment=assertion.environment,attribute.workflow_ref=assertion.workflow_ref"

log() { printf '%s\n' "$*" >&2; }
die() { log "ERROR: $*"; exit 1; }

usage() {
  cat >&2 <<'EOF'
Uso: bash infra/gcp-cloud-run/setup-github-deploy.sh PROJECT_ID [REGION] [opciones]

  PROJECT_ID               ID del proyecto de Google Cloud (p. ej. loyvanta-518615).
  REGION                   Región de Cloud Run y Artifact Registry (por omisión us-east4).

Opciones:
  --repository DUEÑO/REPO  Repositorio de GitHub autorizado (por omisión PALX-software/loyvanta).
  --repository-id ID       ID numérico del repositorio (recomendado). Con él, la federación
                           confía en el ID y no en el nombre: sigue funcionando si el
                           repositorio se renombra y no acepta a otro repositorio que se cree
                           después con el nombre anterior. Se obtiene con:
                             gh api repos/PALX-software/loyvanta --jq .id
                           (si gh pide iniciar sesión: gh auth login). No puede ir vacío.
  -h, --help               Muestra esta ayuda.

Requisito: setup.sh ya creó el servicio loyvanta-api, la cuenta loyvanta-api@ y el
repositorio de imágenes loyvanta en la misma región.
EOF
}

# Condición de atributos del proveedor (CEL). Solo pasa un token de GitHub Actions si viene
# del repositorio (por ID si se conoce; si no, por nombre), de master, del environment
# production (que exige aprobación) y del flujo de despliegue.
attribute_condition() {
  local repo_clause
  if [[ -n "$REPOSITORY_ID" ]]; then
    repo_clause="assertion.repository_id == '$REPOSITORY_ID'"
  else
    repo_clause="assertion.repository == '$REPOSITORY'"
  fi
  printf "%s && assertion.ref == '%s' && assertion.environment == '%s' && assertion.workflow_ref.endsWith('/%s@%s')" \
    "$repo_clause" "$BRANCH_REF" "$ENVIRONMENT" "$WORKFLOW_FILE" "$BRANCH_REF"
}

# Identidades del pool autorizadas a actuar como la cuenta desplegadora.
principal_set() {
  local base="principalSet://iam.googleapis.com/projects/${PROJECT_NUMBER}/locations/global/workloadIdentityPools/${POOL_ID}"
  if [[ -n "$REPOSITORY_ID" ]]; then
    printf '%s/attribute.repository_id/%s' "$base" "$REPOSITORY_ID"
  else
    printf '%s/attribute.repository/%s' "$base" "$REPOSITORY"
  fi
}

retry() {
  local attempt
  for attempt in 1 2 3 4 5; do
    if "$@" >/dev/null 2>&1; then return 0; fi
    (( attempt == 5 )) && return 1
    sleep "${LOYVANTA_RETRY_DELAY_S:-5}"
  done
}

enable_apis() {
  log "Habilitando APIs (IAM, IAM Credentials, STS)…"
  gcloud services enable iam.googleapis.com iamcredentials.googleapis.com sts.googleapis.com \
    --project "$PROJECT_ID" >/dev/null || die "no se pudieron habilitar las APIs"
}

check_prerequisites() {
  gcloud run services describe "$SERVICE" --project "$PROJECT_ID" --region "$REGION" --format='value(metadata.name)' >/dev/null 2>&1 \
    || die "no existe el servicio $SERVICE en $REGION: corre primero infra/gcp-cloud-run/setup.sh"
  gcloud iam service-accounts describe "$RUNTIME_SA" --project "$PROJECT_ID" >/dev/null 2>&1 \
    || die "no existe la cuenta $RUNTIME_SA: corre primero infra/gcp-cloud-run/setup.sh"
  gcloud artifacts repositories describe "$AR_REPOSITORY" --project "$PROJECT_ID" --location "$REGION" >/dev/null 2>&1 \
    || die "no existe el repositorio de imágenes $AR_REPOSITORY en $REGION: corre primero infra/gcp-cloud-run/setup.sh"
}

ensure_pool() {
  local state
  if state="$(gcloud iam workload-identity-pools describe "$POOL_ID" --project "$PROJECT_ID" --location global \
      --format='value(state)' 2>/dev/null)"; then
    if [[ "$state" == DELETED ]]; then
      log "Restaurando el pool de identidades $POOL_ID (estaba borrado)"
      gcloud iam workload-identity-pools undelete "$POOL_ID" --project "$PROJECT_ID" --location global >/dev/null \
        || die "no se pudo restaurar el pool $POOL_ID"
    fi
  else
    log "Creando el pool de identidades $POOL_ID"
    gcloud iam workload-identity-pools create "$POOL_ID" --project "$PROJECT_ID" --location global \
      --display-name="GitHub Actions" --description="Despliegue automático de Loyvanta" >/dev/null \
      || die "no se pudo crear el pool $POOL_ID"
  fi
}

# El pool es solo para este despliegue: cualquier otro proveedor podría dejar entrar identidades
# con otra condición y la autorización de la cuenta (principalSet por atributo del pool) las
# aceptaría. Si hay otro, se detiene.
check_pool_providers() {
  local others
  others="$(gcloud iam workload-identity-pools providers list --project "$PROJECT_ID" --location global \
    --workload-identity-pool "$POOL_ID" --show-deleted --format='value(name.basename())')" \
    || die "no se pudieron listar los proveedores del pool $POOL_ID"
  others="$(printf '%s\n' "$others" | grep -vx -e "$PROVIDER_ID" -e '' || true)"
  if [[ -n "$others" ]]; then
    log "El pool $POOL_ID tiene otros proveedores: $(printf '%s' "$others" | tr '\n' ' ')"
    log "Este pool debe ser exclusivo del despliegue de Loyvanta. Bórralos (o muévelos a otro pool):"
    local other
    while IFS= read -r other; do
      log "  gcloud iam workload-identity-pools providers delete $other --project $PROJECT_ID --location global --workload-identity-pool $POOL_ID"
    done <<<"$others"
    log "Un proveedor borrado sigue en estado DELETED unos 30 días y también cuenta aquí: espera a que"
    log "desaparezca o, si era de Loyvanta, restáuralo con «providers undelete» y vuelve a correr este script."
    exit 1
  fi
}

# Crea el proveedor o lo actualiza con la condición y el mapeo actuales (converge si alguien
# los cambió a mano). Un proveedor borrado (DELETED, se conserva unos 30 días con el mismo ID)
# se restaura primero: con ese ID no se puede crear otro.
ensure_provider() {
  local verb=create-oidc state
  if state="$(gcloud iam workload-identity-pools providers describe "$PROVIDER_ID" --project "$PROJECT_ID" \
      --location global --workload-identity-pool "$POOL_ID" --format='value(state)' 2>/dev/null)"; then
    verb=update-oidc
    if [[ "$state" == DELETED ]]; then
      log "Restaurando el proveedor $PROVIDER_ID (estaba borrado); se le aplica de nuevo la condición."
      gcloud iam workload-identity-pools providers undelete "$PROVIDER_ID" --project "$PROJECT_ID" \
        --location global --workload-identity-pool "$POOL_ID" >/dev/null \
        || die "no se pudo restaurar el proveedor $PROVIDER_ID"
    fi
  fi
  log "Proveedor OIDC $PROVIDER_ID ($verb). Condición: $CONDITION"
  gcloud iam workload-identity-pools providers "$verb" "$PROVIDER_ID" --project "$PROJECT_ID" \
    --location global --workload-identity-pool "$POOL_ID" \
    --display-name="GitHub $REPOSITORY" \
    --issuer-uri="$ISSUER" \
    --attribute-mapping="$ATTRIBUTE_MAPPING" \
    --attribute-condition="$CONDITION" >/dev/null \
    || die "no se pudo configurar el proveedor $PROVIDER_ID"
}

ensure_deployer() {
  if ! gcloud iam service-accounts describe "$DEPLOYER_SA" --project "$PROJECT_ID" >/dev/null 2>&1; then
    log "Creando la cuenta de servicio $DEPLOYER_SA_NAME"
    gcloud iam service-accounts create "$DEPLOYER_SA_NAME" --project "$PROJECT_ID" \
      --display-name="Loyvanta API (despliegue desde GitHub)" >/dev/null \
      || die "no se pudo crear la cuenta $DEPLOYER_SA_NAME"
  fi
}

grant_resource_roles() {
  local member="serviceAccount:$DEPLOYER_SA"
  retry gcloud run services add-iam-policy-binding "$SERVICE" --project "$PROJECT_ID" --region "$REGION" \
    --member="$member" --role=roles/run.developer --condition=None \
    || die "no se pudo dar run.developer sobre $SERVICE"
  retry gcloud iam service-accounts add-iam-policy-binding "$RUNTIME_SA" --project "$PROJECT_ID" \
    --member="$member" --role=roles/iam.serviceAccountUser --condition=None \
    || die "no se pudo dar iam.serviceAccountUser sobre $RUNTIME_SA"
  retry gcloud artifacts repositories add-iam-policy-binding "$AR_REPOSITORY" --project "$PROJECT_ID" \
    --location "$REGION" --member="$member" --role=roles/artifactregistry.writer --condition=None \
    || die "no se pudo dar artifactregistry.writer sobre $AR_REPOSITORY"
}

# Solo el repositorio de GitHub puede actuar como la cuenta desplegadora. Quita cualquier otra
# identidad con workloadIdentityUser o serviceAccountTokenCreator sobre ella (p. ej. la forma
# por nombre después de pasar a --repository-id).
grant_federation() {
  local expected policy member
  expected="$(principal_set)"
  retry gcloud iam service-accounts add-iam-policy-binding "$DEPLOYER_SA" --project "$PROJECT_ID" \
    --member="$expected" --role=roles/iam.workloadIdentityUser --condition=None \
    || die "no se pudo autorizar al repositorio a usar $DEPLOYER_SA"
  policy="$(gcloud iam service-accounts get-iam-policy "$DEPLOYER_SA" --project "$PROJECT_ID" --format=json)" \
    || die "no se pudo leer la política de $DEPLOYER_SA"
  while IFS=$'\t' read -r role member; do
    [[ -n "$member" ]] || continue
    log "Quitando $role de $member sobre $DEPLOYER_SA (no corresponde a este repositorio)"
    gcloud iam service-accounts remove-iam-policy-binding "$DEPLOYER_SA" --project "$PROJECT_ID" \
      --member="$member" --role="$role" --condition=None </dev/null >/dev/null \
      || die "no se pudo quitar $role de $member"
  done < <(printf '%s' "$policy" | python3 -I -c '
import json, sys
expected = sys.argv[1]
watched = {"roles/iam.workloadIdentityUser", "roles/iam.serviceAccountTokenCreator"}
for binding in (json.load(sys.stdin) or {}).get("bindings") or []:
    if binding.get("role") in watched:
        for member in binding.get("members") or []:
            if member != expected:
                print(binding["role"] + "\t" + member)
' "$expected")
}

# La cuenta desplegadora no debe tener roles a nivel de proyecto ni llaves. Este script nunca
# los da; si alguien los agregó a mano, se detiene y explica cómo quitarlos.
audit_deployer() {
  local policy roles keys
  policy="$(gcloud projects get-iam-policy "$PROJECT_ID" --format=json)" \
    || die "no se pudo leer la política del proyecto para auditar $DEPLOYER_SA"
  roles="$(printf '%s' "$policy" | python3 -I -c '
import json, sys
member = "serviceAccount:" + sys.argv[1]
print(" ".join(sorted(b["role"] for b in (json.load(sys.stdin) or {}).get("bindings") or [] if member in (b.get("members") or []))))
' "$DEPLOYER_SA")"
  if [[ -n "$roles" ]]; then
    log "La cuenta $DEPLOYER_SA tiene roles a nivel de proyecto: $roles"
    log "Quítalos (solo debe tener permisos sobre el servicio, la cuenta de ejecución y el repositorio de imágenes):"
    local role
    for role in $roles; do
      log "  gcloud projects remove-iam-policy-binding $PROJECT_ID --member=serviceAccount:$DEPLOYER_SA --role=$role"
    done
    exit 1
  fi
  # Política de la propia cuenta: solo el repositorio puede usarla (workloadIdentityUser del
  # principalSet). Nadie más puede administrarla, crearle llaves ni tokens (owner, keyAdmin,
  # tokenCreator, serviceAccountUser…).
  local sa_policy extra
  sa_policy="$(gcloud iam service-accounts get-iam-policy "$DEPLOYER_SA" --project "$PROJECT_ID" --format=json)" \
    || die "no se pudo leer la política de $DEPLOYER_SA"
  extra="$(printf '%s' "$sa_policy" | python3 -I -c '
import json, sys
expected = sys.argv[1]
for binding in (json.load(sys.stdin) or {}).get("bindings") or []:
    for member in binding.get("members") or []:
        if not (binding.get("role") == "roles/iam.workloadIdentityUser" and member == expected and not binding.get("condition")):
            print(binding.get("role", "") + "\t" + member)
' "$(principal_set)")"
  if [[ -n "$extra" ]]; then
    log "La cuenta $DEPLOYER_SA tiene permisos sobre sí misma que no corresponden a este despliegue:"
    local role member
    while IFS=$'\t' read -r role member; do
      log "  gcloud iam service-accounts remove-iam-policy-binding $DEPLOYER_SA --project $PROJECT_ID --member=$member --role=$role"
    done <<<"$extra"
    exit 1
  fi
  keys="$(gcloud iam service-accounts keys list --iam-account "$DEPLOYER_SA" --project "$PROJECT_ID" \
    --managed-by=user --format='value(name.basename())')" || die "no se pudieron listar las llaves de $DEPLOYER_SA"
  if [[ -n "$keys" ]]; then
    log "La cuenta $DEPLOYER_SA tiene llaves creadas por usuarios; el despliegue usa federación y no las necesita."
    local key
    for key in $keys; do
      log "  gcloud iam service-accounts keys delete $key --iam-account $DEPLOYER_SA --project $PROJECT_ID"
    done
    exit 1
  fi
}

print_next_steps() {
  local provider="projects/${PROJECT_NUMBER}/locations/global/workloadIdentityPools/${POOL_ID}/providers/${PROVIDER_ID}"
  cat <<EOF

================ Despliegue automático listo en Google Cloud ================
Falta GitHub ($REPOSITORY). Hazlo en este orden:

1. Environment «production» (Settings → Environments → New environment → production):
   - Required reviewers: quienes aprueban despliegues. Si solo una persona aprueba, ponla a
     ella y deja «Prevent self-review» desactivado (así puede aprobar sus propios cambios).
     Con dos o más personas, activa «Prevent self-review».
   - Desactiva «Allow administrators to bypass configured protection rules».
   - Deployment branches and tags → Selected branches and tags → solo «master».
   - No hace falta ningún secreto: la autenticación es por federación (OIDC).
   Si no aparece «Required reviewers», NO sigas con el paso 2: sin aprobación, cada cambio
   en master se publicaría solo.

2. Variables del repositorio (Settings → Secrets and variables → Actions → Variables; no
   son secretas). Crea GCP_WIF_PROVIDER al final: en cuanto exista, el flujo queda activo.

  GCP_DEPLOYER_SA  = $DEPLOYER_SA
  GCP_PROJECT_ID   = $PROJECT_ID
  GCP_REGION       = $REGION
  GCP_WIF_PROVIDER = $provider

3. Prueba: Actions → «Despliegue de la API» → Run workflow (rama master). El job espera la
   aprobación; al aprobarlo compila la imagen, la despliega sin tráfico, comprueba /ready
   (conexión y migraciones) y solo entonces le pasa el tráfico.
=============================================================================
EOF
}

main() {
  PROJECT_ID=""
  REGION="us-east4"
  REPOSITORY="$DEFAULT_REPOSITORY"
  REPOSITORY_ID=""
  local positional=() id_given=false
  while (( $# > 0 )); do
    case "$1" in
      -h|--help) usage; exit 0 ;;
      --repository) [[ $# -ge 2 ]] || die "--repository necesita DUEÑO/REPO"; REPOSITORY="$2"; shift 2 ;;
      --repository=*) REPOSITORY="${1#--repository=}"; shift ;;
      --repository-id) [[ $# -ge 2 ]] || die "--repository-id necesita el ID numérico"; REPOSITORY_ID="$2"; id_given=true; shift 2 ;;
      --repository-id=*) REPOSITORY_ID="${1#--repository-id=}"; id_given=true; shift ;;
      -*) usage; die "opción desconocida: $1" ;;
      *) positional+=("$1"); shift ;;
    esac
  done
  (( ${#positional[@]} >= 1 && ${#positional[@]} <= 2 )) || { usage; exit 2; }
  PROJECT_ID="${positional[0]}"
  [[ ${#positional[@]} -eq 2 ]] && REGION="${positional[1]}"
  [[ "$PROJECT_ID" =~ ^[a-z][a-z0-9-]{4,28}[a-z0-9]$ ]] || die "PROJECT_ID no válido: $PROJECT_ID"
  [[ "$REGION" =~ ^[a-z]+-[a-z]+[0-9]+$ ]] || die "REGION no válida: $REGION"
  # Solo caracteres que no pueden romper la condición CEL ni el principalSet.
  [[ "$REPOSITORY" =~ ^[A-Za-z0-9-]+/[A-Za-z0-9._-]+$ ]] || die "--repository no válido: $REPOSITORY"
  # Un --repository-id vacío (p. ej. porque falló `gh api`) no cae en silencio a confiar en el nombre.
  if [[ "$id_given" == true ]]; then
    [[ "$REPOSITORY_ID" =~ ^[1-9][0-9]{0,19}$ ]] \
      || die "--repository-id debe ser el ID numérico del repositorio (recibido: '$REPOSITORY_ID'). Obténlo con: gh api repos/$REPOSITORY --jq .id (si falla: gh auth login)"
  fi
  local tool
  for tool in gcloud python3; do
    command -v "$tool" >/dev/null || die "falta $tool (usa Cloud Shell)"
  done

  RUNTIME_SA="${RUNTIME_SA_NAME}@${PROJECT_ID}.iam.gserviceaccount.com"
  DEPLOYER_SA="${DEPLOYER_SA_NAME}@${PROJECT_ID}.iam.gserviceaccount.com"
  PROJECT_NUMBER="$(gcloud projects describe "$PROJECT_ID" --format='value(projectNumber)')" \
    || die "no se pudo leer el número del proyecto $PROJECT_ID"
  [[ "$PROJECT_NUMBER" =~ ^[0-9]+$ ]] || die "número de proyecto no válido: '$PROJECT_NUMBER'"
  CONDITION="$(attribute_condition)"
  log "Proyecto: $PROJECT_ID ($PROJECT_NUMBER) · Región: $REGION · Repositorio: $REPOSITORY${REPOSITORY_ID:+ (ID $REPOSITORY_ID)}"
  [[ -n "$REPOSITORY_ID" ]] || log "Aviso: sin --repository-id la federación confía en el nombre del repositorio."

  enable_apis
  check_prerequisites
  ensure_pool
  check_pool_providers
  ensure_provider
  ensure_deployer
  grant_resource_roles
  grant_federation
  audit_deployer
  print_next_steps
}

if [[ "${BASH_SOURCE[0]}" == "$0" ]]; then
  main "$@"
fi
