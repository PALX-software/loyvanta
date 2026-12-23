# API de Loyvanta en Google Cloud Run

Esta guía publica la API de Loyvanta (carpeta `server/`) en **Google Cloud Run**. La base de
datos sigue en el proyecto Supabase de Loyvanta. No hace falta saber programar: son clics en
la consola de Google Cloud y un comando en Cloud Shell (una terminal en el navegador que
Google da sin instalar nada).

Qué hace el script `setup.sh`:

- Activa los servicios de Google que se necesitan.
- Genera una contraseña nueva y segura para la base de datos y las claves internas de la API,
  y las guarda en **Secret Manager** (la caja fuerte de Google). Nunca las muestra en pantalla
  ni las guarda en archivos.
- Muestra un **verificador** de la contraseña que se le pasa al operador de Supabase (ver
  abajo qué es y por qué es seguro).
- Crea dos cuentas de servicio con permisos mínimos: `loyvanta-api` (la API; solo puede leer
  sus secretos) y `loyvanta-build` (solo compila la imagen).
- Compila la imagen de `server/Dockerfile`, la publica en Cloud Run y comprueba que conecte a
  la base antes de mandarle usuarios.

## 1. Crear el proyecto

1. Entra a <https://console.cloud.google.com> con la cuenta de Google del titular.
2. Arriba, en el selector de proyectos, elige **Proyecto nuevo**.
3. Nombre: `loyvanta-prod` (o similar). Anota el **ID del proyecto** que aparece debajo del
   nombre (por ejemplo `loyvanta-prod` o `loyvanta-prod-123456`): es el que se usa en el comando.
4. Pulsa **Crear** y espera a que termine.

## 2. Activar la facturación y una alerta de presupuesto

Cloud Run pide una cuenta de facturación aunque el uso de Loyvanta quepa en el nivel gratuito.

1. Menú ☰ → **Facturación** → vincula el proyecto a una cuenta de facturación (crea una con
   tarjeta si no existe).
2. **Nivel gratuito.** Con poco tráfico, Loyvanta suele quedar dentro del nivel gratuito:
   - Cloud Run incluye cada mes alrededor de 2 millones de peticiones, 180,000 vCPU-segundos y
     360,000 GiB-segundos de memoria por cuenta de facturación, con el cobro por petición que
     usa el script. Cuando no hay visitas la instancia se apaga y no cobra.
   - Artifact Registry (donde se guardan las imágenes) incluye unos 0.5 GB. El script deja una
     limpieza automática que conserva solo las últimas 3 imágenes.
   - Secret Manager incluye 6 versiones de secretos activas. La API usa 3; cada rotación suma
     una, así que conviene destruir las versiones viejas (ver «Opciones del script»).
   - Cloud Build incluye minutos de compilación gratuitos al mes.

   **Google puede cambiar estas condiciones**; revisa <https://cloud.google.com/run/pricing>.
3. Recomendado: **Facturación → Presupuestos y alertas → Crear presupuesto**, monto
   **$1 USD**, alertas al 50 %, 90 % y 100 %. Así llega un correo si algo empieza a costar.
   (La alerta avisa, no detiene el servicio.)

## 3. Abrir Cloud Shell y obtener el código

1. Arriba a la derecha pulsa el ícono **Activar Cloud Shell** (`>_`). Se abre una terminal
   abajo; si pregunta, pulsa **Autorizar**.
2. El repositorio es **privado**. Crea en GitHub un token **fine-grained** de corta duración:
   GitHub → Settings → Developer settings → Personal access tokens → **Fine-grained tokens** →
   Generate new token, con caducidad de 1 día, acceso solo al repositorio
   `PALX-software/loyvanta` y permiso **Contents: Read-only**.
3. Clona el repositorio en Cloud Shell:

   ```sh
   git clone https://github.com/PALX-software/loyvanta
   cd loyvanta
   ```

   Git pide el usuario de GitHub y una contraseña: pega el token. Al terminar, **revoca el
   token** en GitHub (misma pantalla → Delete); para actualizar el código más adelante se crea
   otro. Otra opción: en Cloud Shell, menú ⋮ → **Subir**, y subir un `.zip` del código.

   Si se corre el script fuera de una copia del repositorio, lo clona solo en `~/loyvanta`,
   pero se recomienda correrlo desde la copia.

## 4. Correr el script (dos veces)

**Primera vez** (reemplaza `ID_DEL_PROYECTO`):

```sh
bash infra/gcp-cloud-run/setup.sh ID_DEL_PROYECTO us-east4
```

`us-east4` es Virginia (EE. UU.), la región más cercana a la base de Supabase (us-east-1).

En cuanto guarda la contraseña, imprime algo como:

```
ALTER ROLE loyvanta_api PASSWORD 'SCRAM-SHA-256$4096:…';
```

Pásale **esa línea completa** al operador de Supabase. El operador la ejecuta en el SQL Editor
del proyecto Loyvanta. En esta primera corrida el script **no despliega todavía**.

> **¿Qué es el verificador?** Es una huella salada de la contraseña (SCRAM-SHA-256), la misma
> que PostgreSQL guarda internamente. Con ella la base puede comprobar la contraseña, pero
> nadie puede iniciar sesión con el verificador ni recuperar la contraseña a partir de él.
> La contraseña real solo existe en Secret Manager. Aun así, compártelo solo con el operador.
>
> El verificador **no se puede volver a mostrar** (el script no guarda la contraseña en
> ningún otro lado). Si se pierde antes de aplicarlo, genera otro con `--rotate db`.

**Segunda vez**, en cuanto el operador confirme que lo aplicó:

```sh
bash infra/gcp-cloud-run/setup.sh ID_DEL_PROYECTO us-east4 --confirm-db-applied
```

Compila y despliega (tarda unos minutos), comprueba que la API conecte a la base y solo
entonces marca la contraseña como confirmada. Al final muestra la dirección de la API, por
ejemplo `https://loyvanta-api-xxxxx-uk.a.run.app`, y los comandos para comprobarla:

```sh
curl -fsS https://loyvanta-api-xxxxx-uk.a.run.app/health   # {"ok":true,"imageUploads":false}
curl -fsS https://loyvanta-api-xxxxx-uk.a.run.app/ready    # {"ok":true} = conecta a la base
```

Si la API no logra conectar, el script lo dice y la contraseña queda pendiente: revisa con el
operador que el `ALTER ROLE` se haya aplicado tal cual y vuelve a correr con
`--confirm-db-applied` (o con `--rotate db` si el verificador se perdió).

Después, el script se puede volver a correr sin opciones cuando se quiera (por ejemplo, para
publicar una versión nueva del código después de `git pull`): no cambia los secretos.

## 5. Conectar la web

En Cloudflare Pages (proyecto de la web) → Settings → Variables, pon `NEXT_PUBLIC_API_URL`
con la dirección de Cloud Run **sin barra final** y vuelve a desplegar la web. Detalle y orden
completo en la sección «API en Google Cloud Run (plan actual)» de
[DEPLOYMENT.md](../../DEPLOYMENT.md).

Si más adelante se usa un dominio propio para la API (por ejemplo `api.loyvanta.com.mx`), su
registro DNS en Cloudflare debe quedar **sin proxy (nube gris)**: con la nube naranja, la API
vería la IP de Cloudflare en lugar de la del usuario y el límite de intentos de inicio de
sesión bloquearía a muchos usuarios a la vez.

## Opciones del script

| Opción | Para qué |
|---|---|
| `--confirm-db-applied` | El operador ya aplicó el verificador de la contraseña pendiente. Si la API ya existe, despliega una revisión candidata **sin tráfico**, comprueba `/ready` y solo si responde bien le pasa los usuarios. Si falla, los usuarios siguen en la revisión anterior. |
| `--rotate db` | Contraseña nueva de la base. Imprime otro verificador y no despliega; la API sigue con la contraseña anterior. En cuanto el operador lo aplique, corre de inmediato con `--confirm-db-applied` (desde ese momento la revisión anterior ya no puede abrir conexiones nuevas). También sirve si se perdió un verificador sin aplicar. |
| `--rotate jwt` | Clave nueva de las sesiones. **Cierra la sesión de todos los usuarios.** |
| `--rotate lead-ip` | Clave nueva para el hash de IP del formulario de contacto. |
| `--rotate all` | Las tres. |
| `--secrets-only` | Solo prepara servicios, secretos y cuentas de servicio, sin desplegar. |

Variables opcionales:

- `LOYVANTA_CLIENT_URL`: origen HTTPS de la web (por omisión `https://loyvanta.zeqhora.com`).
  Si el servicio ya tiene otro `CLIENT_URL`, el script lo respeta y solo lo cambia cuando se
  define esta variable, por ejemplo
  `LOYVANTA_CLIENT_URL=https://loyvanta.com.mx bash infra/gcp-cloud-run/setup.sh ID us-east4`.
- Orígenes web adicionales (otros dominios de la web): variable `CORS_ALLOWED_ORIGINS` de la
  API, orígenes HTTPS separados por comas; ver DEPLOYMENT.md.

Cada rotación crea una versión nueva del secreto. Después de comprobar que la API funciona,
destruye las versiones viejas (Secret Manager → el secreto → versiones → Destruir): cuentan
para la cuota gratuita y la contraseña anterior ya no sirve. No destruyas la versión que use
la revisión en servicio.

## Mercado Pago y Stripe (después)

Son opcionales. Cada valor se guarda como secreto sin escribirlo en pantalla ni en archivos.
`read -rs` lo pide sin mostrarlo; pega el valor y pulsa Enter:

```sh
P=ID_DEL_PROYECTO R=us-east4
read -rs VALOR && printf '%s' "$VALOR" | gcloud secrets create loyvanta-mercadopago-access-token --project "$P" --data-file=- ; unset VALOR
read -rs VALOR && printf '%s' "$VALOR" | gcloud secrets create loyvanta-mercadopago-webhook-secret --project "$P" --data-file=- ; unset VALOR
for s in loyvanta-mercadopago-access-token loyvanta-mercadopago-webhook-secret; do
  gcloud secrets add-iam-policy-binding "$s" --project "$P" \
    --member="serviceAccount:loyvanta-api@$P.iam.gserviceaccount.com" --role=roles/secretmanager.secretAccessor
done
gcloud run services update loyvanta-api --project "$P" --region "$R" \
  --update-secrets MERCADOPAGO_ACCESS_TOKEN=loyvanta-mercadopago-access-token:1,MERCADOPAGO_WEBHOOK_SECRET=loyvanta-mercadopago-webhook-secret:1
```

Para Stripe es igual con `loyvanta-stripe-secret-key` → `STRIPE_SECRET_KEY` y
`loyvanta-stripe-webhook-secret` → `STRIPE_WEBHOOK_SECRET`. Las direcciones de los webhooks
son `<URL de Cloud Run>/webhooks/mercadopago` y `<URL de Cloud Run>/subscription/webhook`
(o el dominio propio cuando exista). Mercado Pago necesita las dos variables a la vez: la
API no arranca con una sola. El script usa `--update-secrets`, así que volver a correrlo no
borra estos secretos.

## Problemas comunes

- **«Permission denied» al compilar:** el script da a la cuenta `loyvanta-build` el rol
  *Cloud Run Builder*. Los permisos tardan unos minutos en propagarse: espera y vuelve a
  correr el script. Si persiste, copia el mensaje de error completo (no contiene secretos) y
  compártelo con soporte técnico.
- **No permite `--allow-unauthenticated`:** pasa en cuentas de empresa con la política
  «Domain restricted sharing». En una cuenta personal no ocurre; en una de empresa, el
  administrador debe permitir el acceso público al servicio.
- **La primera petición tarda unos segundos:** es el arranque en frío (ver DEPLOYMENT.md).

## Pruebas

```sh
bash infra/gcp-cloud-run/test/test-setup.sh          # con gcloud y curl simulados, sin red
bash infra/gcp-cloud-run/test/test-scram-postgres.sh # contra un PostgreSQL local temporal
```
