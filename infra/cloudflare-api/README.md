# API de Loyvanta en Cloudflare Containers

> Alternativa no usada por ahora (requiere Workers Paid). El plan actual es Google Cloud Run:
> ver [infra/gcp-cloud-run](../gcp-cloud-run/README.md).

Worker `loyvanta-api` que arranca la imagen de `server/Dockerfile` (Node 22, puerto 4000) en
Cloudflare Containers y le reenvía las peticiones. No modifica el código de `server/`.

- `src/index.ts`: Worker y Durable Object `ApiContainer`. Inicia el contenedor con
  `ctx.container.start()` (instancia `basic`, salida a Internet para el pooler de Supabase,
  Stripe y Anthropic), espera `/health` hasta 60 s con una sola promesa compartida por las
  peticiones concurrentes, reenvía método, ruta, consulta, encabezados y cuerpo, y transmite
  la respuesta sin almacenarla (el asistente puede usar streaming). Si no arranca responde 503
  en JSON sin detalles internos. El contenedor se apaga tras 15 min sin tráfico.
- `src/proxy.ts`: funciones puras (entorno permitido, presupuesto de conexiones de
  `DATABASE_URL`, encabezados, elección de instancia).
- Sin `CF-Connecting-IP` válida el Worker responde 400. Si faltan `DATABASE_URL` o
  `JWT_SECRET`, o la configuración es inválida (p. ej. `connection_limit` distinto de 1 o 2),
  responde 503 «configuración incompleta» y el contenedor nunca arranca.
- Tras desplegar una imagen nueva, cada instancia reemplaza su contenedor anterior en la
  primera petición (SIGTERM, hasta 10 s de espera y luego `destroy`).

## IP del cliente y `trust proxy`

`server/src/app.ts` usa `app.set("trust proxy", 1)` en producción: `req.ip` es la última
entrada de `X-Forwarded-For`. El Worker borra cualquier `X-Forwarded-For`, `X-Real-IP`,
`Forwarded` y `cf-*` que mande el cliente y fija `X-Forwarded-For` con el valor de
`CF-Connecting-IP` (una sola entrada) y `X-Forwarded-Proto: https`. Con `trust proxy` = 1 no
hace falta cambiar la API. Si algún día hubiera otro proxy entre el Worker y Express que
añadiera su IP, habría que subir el valor a 2.

## Configuración y primer despliegue

- `keep_vars: true`: `wrangler deploy` conserva las variables creadas en el panel. Las de
  `vars` en `wrangler.jsonc` (no secretas) se reaplican en cada despliegue.
- No se usa `secrets.required`: haría fallar el primer despliegue, porque los secretos solo
  se pueden cargar en un Worker que ya existe. Se despliega primero (responde 503 mientras
  falten secretos) y luego se cargan `DATABASE_URL` y `JWT_SECRET` en el panel o con
  `npx wrangler secret put <NOMBRE>`. La API con plazas también exige `TOTP_ENCRYPTION_KEY`
  (32 caracteres o más, distinta de `JWT_SECRET`): sin ella el contenedor no arranca.
- `DATABASE_URL`: si no trae `connection_limit` se fija en 2 y `pool_timeout` en 10 s. El
  rol `loyvanta_api` admite 5 conexiones: 2 instancias × 2 = 4, una libre. Se rechaza con
  503 si trae espacios, saltos de línea o caracteres de control (por ejemplo, un salto de
  línea final al pegar el secreto); el registro del Worker nombra la variable, la respuesta
  pública es genérica.
- Rotar secretos o cambiar variables: un contenedor vivo conserva el entorno con el que
  arrancó. Al guardar un secreto (panel o `wrangler secret put`) Cloudflare crea una versión
  nueva y reinicia los Durable Objects; en la primera petición cada instancia compara la
  huella SHA-256 del entorno (guardada en su almacenamiento, nunca en registros) con la del
  contenedor vivo y, si cambió, lo detiene (SIGTERM, 10 s de drenado) y arranca otro con el
  entorno nuevo. Si el contenedor no se reemplaza (por ejemplo, el secreto se cambió sin
  crear versión nueva), basta con volver a desplegar el Worker.

## Instancias y límites en memoria

Hay dos instancias con nombre (`api-0`, `api-1`). Cada IP va siempre a la misma instancia
(hash FNV-1a de `CF-Connecting-IP`); sin IP la petición se rechaza con 400. Los contadores de
`server/src/lib/authRateLimit.ts` y `server/src/assistant/rateLimit.ts` viven en memoria de
cada instancia y se pierden al apagarse el contenedor:

- Intentos fallidos por IP (50) y registros por IP (50): exactos, porque la IP siempre cae en
  la misma instancia.
- Intentos fallidos por correo desde una misma IP (10 por portal en 15 min): exactos. Desde
  cualquier IP (50): un atacante que rota IPs los reparte entre las dos instancias y llega a 100
  (N × 50). Lo mismo pasa con el tope de códigos del superadministrador, el de imágenes por hora
  y el gasto diario del Asistente: con dos instancias, el tope real es el doble.
- Asistente (20 preguntas por usuario en 10 min): igual si el usuario cambia de IP; hasta 40.
- Un reinicio por inactividad (15 min) o por despliegue reinicia los contadores.

Recomendación: mantener 2 instancias (o 1 si el tráfico es bajo, con límites exactos pero sin
redundancia). Si se necesitan más, mover los contadores a PostgreSQL antes de subir el número.

## Comandos

```sh
npm ci
npm run typecheck
npm test
npx wrangler deploy --dry-run --outdir dist   # requiere Docker en ejecución (construye la imagen)
```

El despliegue lo hace Workers Builds; ver la sección «Alternativa no usada por ahora: API en Cloudflare Containers» de
[DEPLOYMENT.md](../../DEPLOYMENT.md).
