#!/usr/bin/env bash
# Despliega en Cloud Run una imagen ya publicada en Artifact Registry, sin mover tráfico hasta
# comprobarla. Lo usa .github/workflows/deploy-api.yml (cuenta loyvanta-deployer); también se
# puede correr a mano con una cuenta con los mismos permisos.
#
# Uso:
#   bash infra/gcp-cloud-run/deploy-api.sh PROJECT_ID REGION IMAGEN@sha256:DIGEST
#
# Pasos:
#   1. Revisa que la configuración del servicio sea la de la revisión en servicio: si la última
#      revisión creada no recibe tráfico y no es una candidata de este script (p. ej. una
#      candidata de setup.sh con una contraseña de base pendiente), se detiene sin desplegar.
#   2. Despliega SOLO la imagen (`--image`): la revisión nueva conserva la cuenta de ejecución,
#      los secretos (con sus versiones fijas), las variables y los límites que dejó setup.sh.
#      Queda sin tráfico, con la etiqueta «candidata-ci».
#   3. Espera a que <URL de la etiqueta>/ready responda {"ok":true}: conexión a la base y todas
#      las migraciones de la imagen aplicadas (server/src/lib/migrationStatus.ts).
#   4. Solo entonces le pasa el 100 % del tráfico, quita la etiqueta y vuelve a comprobar /ready
#      en la URL del servicio; si falla, regresa el tráfico a la revisión anterior.
#   5. Marca la imagen con «en-servicio» (y la anterior con «anterior») para que la limpieza de
#      Artifact Registry que configura setup.sh nunca las borre.
# Si algo falla, no mueve tráfico (o lo regresa) y termina con un mensaje en español.
# No lee ni imprime secretos.
set -euo pipefail

readonly SERVICE="loyvanta-api"
readonly AR_REPOSITORY="loyvanta"
readonly CANDIDATE_TAG="candidata-ci"
readonly SETUP_CANDIDATE_TAG="candidata"
readonly READY_ATTEMPTS="${LOYVANTA_READY_ATTEMPTS:-20}"
readonly READY_DELAY_S="${LOYVANTA_READY_DELAY_S:-6}"

# En GitHub Actions los errores también se muestran como anotación del job.
log() { printf '%s\n' "$*" >&2; }
die() {
  if [[ "${GITHUB_ACTIONS:-}" == true ]]; then printf '::error::%s\n' "$1"; fi
  log "ERROR: $1"
  shift
  local line
  for line in "$@"; do log "  $line"; done
  exit 1
}

usage() {
  log "Uso: bash infra/gcp-cloud-run/deploy-api.sh PROJECT_ID REGION REGION-docker.pkg.dev/PROJECT_ID/$AR_REPOSITORY/$SERVICE@sha256:DIGEST"
}

service_json() {
  gcloud run services describe "$SERVICE" --project "$PROJECT_ID" --region "$REGION" --format=json
}

# Lee la salida JSON de `gcloud run services describe` (stdin). Modos:
#   serving         revisión con el 100 % del tráfico (vacío si está repartido)
#   latest          última revisión creada
#   url             URL del servicio
#   tagurl ETIQUETA / tagrev ETIQUETA   URL / revisión de una etiqueta
svc_field() {
  python3 -I -c '
import json, sys
mode = sys.argv[1]
data = json.load(sys.stdin) or {}
status = data.get("status") or {}
traffic = status.get("traffic") or []
if mode == "serving":
    full = [t.get("revisionName", "") for t in traffic if t.get("percent") == 100]
    print(full[0] if len(full) == 1 else "")
elif mode == "latest":
    print(status.get("latestCreatedRevisionName", ""))
elif mode == "url":
    print(status.get("url", ""))
elif mode in ("tagurl", "tagrev"):
    key = "url" if mode == "tagurl" else "revisionName"
    print(next((t.get(key, "") for t in traffic if t.get("tag") == sys.argv[2]), ""))
else:
    sys.exit("modo desconocido")
' "$@"
}

# Espera {"ok":true} en <url>/ready. Deja en READY_CODE el último código recibido.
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

# Explicación del último código de /ready (sin datos de la base).
ready_failure_lines() {
  case "$1" in
    MIGRATIONS_PENDING)
      printf '%s\n' \
        "La base de datos no tiene aplicadas todas las migraciones que espera esta versión de la API." \
        "Aplica las migraciones pendientes con la cuenta de operador (infra/supabase/migrations-manual/," \
        "luego python3 infra/supabase/dedicated-setup.py --verify) y vuelve a ejecutar el despliegue." ;;
    MIGRATIONS_UNREADABLE)
      printf '%s\n' \
        "La API no puede leer _prisma_migrations para comprobar las migraciones." \
        "Aplica infra/supabase/migrations-manual/20261225000000_runtime_lee_migraciones.sql (rol postgres)" \
        "y vuelve a ejecutar el despliegue." ;;
    DATABASE_UNAVAILABLE)
      printf '%s\n' \
        "La revisión nueva no pudo conectarse a la base (contraseña, red o límite de conexiones)." \
        "La revisión en servicio usa la misma configuración: revisa también su /ready." ;;
    MIGRATIONS_UNKNOWN)
      printf '%s\n' "La imagen no incluye su lista de migraciones (revisa server/Dockerfile)." ;;
    *)
      printf '%s\n' \
        "La revisión no respondió a tiempo (no arrancó o tardó demasiado)." \
        "Revisa sus registros en Cloud Logging (recurso Cloud Run, servicio $SERVICE)." ;;
  esac
}

# Marca la imagen en servicio para que la limpieza de Artifact Registry no la borre. Un error
# aquí no deshace el despliegue: solo avisa.
tag_served_image() {
  local base="${IMAGE%@*}" digest="${IMAGE#*@}" current
  if current="$(gcloud artifacts docker images describe "$base:en-servicio" --project "$PROJECT_ID" \
      --format='value(image_summary.digest)' 2>/dev/null)" && [[ -n "$current" && "$current" != "$digest" ]]; then
    gcloud artifacts docker tags add "$base:en-servicio" "$base:anterior" --project "$PROJECT_ID" --quiet >/dev/null 2>&1 \
      || log "Aviso: no se pudo marcar la imagen anterior con «anterior»."
  fi
  gcloud artifacts docker tags add "$IMAGE" "$base:en-servicio" --project "$PROJECT_ID" --quiet >/dev/null 2>&1 \
    || log "Aviso: no se pudo marcar la imagen nueva con «en-servicio»; la limpieza de Artifact Registry podría borrarla."
}

main() {
  (( $# == 3 )) || { usage; exit 2; }
  PROJECT_ID="$1" REGION="$2" IMAGE="$3"
  [[ "$PROJECT_ID" =~ ^[a-z][a-z0-9-]{4,28}[a-z0-9]$ ]] || die "PROJECT_ID no válido: $PROJECT_ID"
  [[ "$REGION" =~ ^[a-z]+-[a-z]+[0-9]+$ ]] || die "REGION no válida: $REGION"
  local image_re="^${REGION}-docker\.pkg\.dev/${PROJECT_ID}/${AR_REPOSITORY}/${SERVICE}@sha256:[0-9a-f]{64}$"
  [[ "$IMAGE" =~ $image_re ]] \
    || die "la imagen debe ser $REGION-docker.pkg.dev/$PROJECT_ID/$AR_REPOSITORY/$SERVICE@sha256:<digest> (fija por digest)"
  local tool
  for tool in gcloud python3 curl; do command -v "$tool" >/dev/null || die "falta $tool"; done

  # 1. Estado actual del servicio.
  local json serving latest previous_candidate setup_candidate
  json="$(service_json)" || die "no se pudo leer el servicio $SERVICE (¿existe? ¿permisos de loyvanta-deployer?)"
  serving="$(printf '%s' "$json" | svc_field serving)"
  latest="$(printf '%s' "$json" | svc_field latest)"
  previous_candidate="$(printf '%s' "$json" | svc_field tagrev "$CANDIDATE_TAG")"
  setup_candidate="$(printf '%s' "$json" | svc_field tagrev "$SETUP_CANDIDATE_TAG")"
  [[ -n "$serving" ]] || die "el tráfico de $SERVICE está repartido entre revisiones; no se despliega." \
    "Deja el 100 % en una revisión (gcloud run services update-traffic) y vuelve a intentarlo."
  if [[ "$latest" != "$serving" ]]; then
    if [[ -n "$setup_candidate" && "$setup_candidate" == "$latest" ]]; then
      die "hay una revisión candidata de setup.sh ($latest) que no recibe tráfico; no se despliega." \
        "Suele ser una contraseña de base pendiente: termina con setup.sh --confirm-db-applied (o vuelve a" \
        "correr setup.sh) y después repite este despliegue. Así la revisión nueva no hereda esa configuración."
    elif [[ "$latest" != "$previous_candidate" ]]; then
      die "la última revisión creada ($latest) no recibe tráfico y no es una candidata de este despliegue; no se despliega." \
        "Alguien desplegó sin tráfico a mano. Revisa su configuración y pásale el tráfico o vuelve a desplegar" \
        "la revisión en servicio ($serving) con setup.sh antes de repetir este despliegue."
    fi
    log "Se reemplaza la candidata anterior $latest, que no recibió tráfico."
  fi
  log "Revisión en servicio: $serving"

  # 2. Revisión candidata sin tráfico, con la configuración actual y solo la imagen nueva.
  log "Desplegando $IMAGE como candidata sin tráfico…"
  gcloud run deploy "$SERVICE" --project "$PROJECT_ID" --region "$REGION" --image "$IMAGE" \
    --no-traffic --tag "$CANDIDATE_TAG" --quiet \
    || die "no se pudo crear la revisión candidata; el tráfico sigue en $serving."
  local candidate candidate_url
  json="$(service_json)" || die "no se pudo leer el servicio después de desplegar; el tráfico sigue en $serving."
  candidate="$(printf '%s' "$json" | svc_field tagrev "$CANDIDATE_TAG")"
  candidate_url="$(printf '%s' "$json" | svc_field tagurl "$CANDIDATE_TAG")"
  [[ -n "$candidate" && -n "$candidate_url" ]] || die "no se encontró la revisión candidata; el tráfico sigue en $serving."
  [[ "$(printf '%s' "$json" | svc_field serving)" == "$serving" ]] \
    || die "el tráfico cambió durante el despliegue (¿otro despliegue en curso?); no se mueve nada más."

  # 3. /ready de la candidata: conexión y migraciones.
  log "Comprobando $candidate_url/ready (conexión a la base y migraciones)…"
  if ! wait_ready "$candidate_url"; then
    local lines=()
    mapfile -t lines < <(ready_failure_lines "$READY_CODE")
    die "la revisión candidata $candidate no está lista (${READY_CODE:-sin respuesta}); el tráfico sigue en $serving." "${lines[@]}"
  fi

  # 4. Tráfico a la candidata (por nombre: no a «la última», que podría cambiar).
  log "La candidata respondió bien. Pasando el 100 % del tráfico a $candidate…"
  gcloud run services update-traffic "$SERVICE" --project "$PROJECT_ID" --region "$REGION" \
    --to-revisions "$candidate=100" --remove-tags "$CANDIDATE_TAG" --quiet >/dev/null \
    || die "no se pudo pasar el tráfico a $candidate; revisa con gcloud run services describe $SERVICE."
  local url
  url="$(service_json | svc_field url)" || die "no se pudo leer la URL del servicio después de pasar el tráfico."
  if ! wait_ready "$url"; then
    local code="${READY_CODE:-sin respuesta}"
    if gcloud run services update-traffic "$SERVICE" --project "$PROJECT_ID" --region "$REGION" \
        --to-revisions "$serving=100" --quiet >/dev/null; then
      die "después de pasar el tráfico, $url/ready falló ($code); se regresó el tráfico a $serving."
    fi
    die "después de pasar el tráfico, $url/ready falló ($code) y NO se pudo regresar a $serving." \
      "Revierte a mano: gcloud run services update-traffic $SERVICE --project $PROJECT_ID --region $REGION --to-revisions $serving=100"
  fi

  # 5. Retención de imágenes.
  tag_served_image

  printf '\nDesplegado: %s recibe el 100 %% del tráfico (%s).\n' "$candidate" "$url"
  printf 'Para regresar a la revisión anterior:\n'
  printf '  gcloud run services update-traffic %s --project %s --region %s --to-revisions %s=100\n' \
    "$SERVICE" "$PROJECT_ID" "$REGION" "$serving"
  if [[ -n "${GITHUB_STEP_SUMMARY:-}" ]]; then
    {
      printf '### API desplegada\n\n'
      printf -- '- Revisión en servicio: `%s`\n- Revisión anterior: `%s`\n- Imagen: `%s`\n\n' "$candidate" "$serving" "$IMAGE"
      printf 'Revertir:\n\n```\ngcloud run services update-traffic %s --project %s --region %s --to-revisions %s=100\n```\n' \
        "$SERVICE" "$PROJECT_ID" "$REGION" "$serving"
    } >>"$GITHUB_STEP_SUMMARY"
  fi
}

if [[ "${BASH_SOURCE[0]}" == "$0" ]]; then
  main "$@"
fi
