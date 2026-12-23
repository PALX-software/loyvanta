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
- Crea una cuenta de servicio `loyvanta-api` que solo puede leer esos secretos.
- Compila la imagen de `server/Dockerfile` y la publica en Cloud Run.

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
2. **Nivel gratuito de Cloud Run (diciembre de 2026):** cada mes incluye alrededor de
   2 millones de peticiones, 180,000 vCPU-segundos y 360,000 GiB-segundos de memoria, sumados
   por cuenta de facturación, con el modo de cobro por petición (el que usa el script). Con
   tráfico bajo y las instancias apagándose solas cuando no hay visitas, lo normal es pagar
   **$0**. Cloud Build, Artifact Registry y Secret Manager también tienen cuotas gratuitas
   pequeñas. **Google puede cambiar estas cifras**; revisa <https://cloud.google.com/run/pricing>.
3. Recomendado: **Facturación → Presupuestos y alertas → Crear presupuesto**, monto
   **$1 USD**, alertas al 50 %, 90 % y 100 %. Así llega un correo si algo empieza a costar.
   (La alerta avisa, no detiene el servicio.)

## 3. Abrir Cloud Shell y obtener el código

1. Arriba a la derecha pulsa el ícono **Activar Cloud Shell** (`>_`). Se abre una terminal
   abajo; si pregunta, pulsa **Autorizar**.
2. El repositorio es **privado**. Lo más sencillo es clonarlo en Cloud Shell:

   ```sh
   git clone https://github.com/PALX-software/loyvanta
   cd loyvanta
   ```

   Git pedirá el usuario de GitHub y una contraseña: usa un **token personal** de GitHub
   (GitHub → Settings → Developer settings → Personal access tokens) con permiso de solo
   lectura sobre el repositorio. Otra opción: en Cloud Shell, menú ⋮ → **Subir**, y subir un
   `.zip` del código.

   Si se corre el script fuera de una copia del repositorio, lo clona solo en `~/loyvanta`,
   pero se recomienda correrlo desde la copia.

## 4. Correr el script (dos veces)

**Primera vez** (reemplaza `ID_DEL_PROYECTO`):

```sh
bash infra/gcp-cloud-run/setup.sh ID_DEL_PROYECTO us-east4
```

`us-east4` es Virginia (EE. UU.), la región más cercana a la base de Supabase (us-east-1).

Al terminar imprime algo como:

```
ALTER ROLE loyvanta_api PASSWORD 'SCRAM-SHA-256$4096:…';
```

Pásale **esa línea completa** al operador de Supabase. Él la ejecuta en el SQL Editor del
proyecto Loyvanta. En esta primera corrida el script **no despliega todavía**.

> **¿Qué es el verificador?** Es una huella salada de la contraseña (SCRAM-SHA-256), la misma
> que PostgreSQL guarda internamente. Con ella la base puede comprobar la contraseña, pero
> nadie puede iniciar sesión con el verificador ni recuperar la contraseña a partir de él.
> La contraseña real solo existe en Secret Manager. Aun así, compártelo solo con el operador.

**Segunda vez**, cuando el operador confirme que lo aplicó:

```sh
bash infra/gcp-cloud-run/setup.sh ID_DEL_PROYECTO us-east4
```

Ahora compila y despliega (tarda unos minutos). Al final muestra la dirección de la API, por
ejemplo `https://loyvanta-api-xxxxx-uk.a.run.app`, y los comandos para comprobarla:

```sh
curl -fsS https://loyvanta-api-xxxxx-uk.a.run.app/health   # {"ok":true,"imageUploads":false}
curl -fsS https://loyvanta-api-xxxxx-uk.a.run.app/ready    # {"ok":true} = conecta a la base
```

Si `/ready` responde `{"ok":false}`, revisa con el operador que el `ALTER ROLE` se haya
aplicado tal cual.

El script se puede volver a correr cuando se quiera (por ejemplo, para publicar una versión
nueva del código después de `git pull`): no cambia los secretos que ya existen.

## 5. Conectar la web

En Cloudflare Pages (proyecto de la web) → Settings → Variables, pon `NEXT_PUBLIC_API_URL`
con la dirección de Cloud Run **sin barra final** y vuelve a desplegar la web. Detalle y orden
completo en la sección «API en Google Cloud Run (plan actual)» de
[DEPLOYMENT.md](../../DEPLOYMENT.md).

## Opciones del script

| Opción | Para qué |
|---|---|
| `--rotate db` | Contraseña nueva de la base. Imprime otro verificador y no despliega; después de que el operador lo aplique, vuelve a correr el script sin opciones. La versión en servicio sigue con la contraseña anterior hasta ese despliegue. |
| `--rotate jwt` | Clave nueva de las sesiones. **Cierra la sesión de todos los usuarios.** |
| `--rotate lead-ip` | Clave nueva para el hash de IP del formulario de contacto. |
| `--rotate all` | Las tres. |
| `--secrets-only` | Solo prepara servicios, secretos y cuenta de servicio, sin desplegar. |

Cada rotación crea una versión nueva del secreto. Después de comprobar que la API funciona,
conviene destruir las versiones viejas (Secret Manager → el secreto → versiones → Destruir):
cuentan para la cuota gratuita y la contraseña anterior ya no sirve.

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

- **«Permission denied» al compilar:** en proyectos nuevos la cuenta de cómputo
  predeterminada necesita el rol *Cloud Run Builder*; el script lo asigna. Si sigue fallando,
  espera un par de minutos (los permisos tardan en propagarse) y vuelve a correrlo.
- **No permite `--allow-unauthenticated`:** pasa en cuentas de empresa con la política
  «Domain restricted sharing». En una cuenta personal no ocurre; en una de empresa, el
  administrador debe permitir el acceso público al servicio.
- **La primera petición tarda unos segundos:** es el arranque en frío (ver DEPLOYMENT.md).

## Pruebas

```sh
bash infra/gcp-cloud-run/test/test-setup.sh          # con gcloud simulado, sin red
bash infra/gcp-cloud-run/test/test-scram-postgres.sh # contra un PostgreSQL local temporal
```
