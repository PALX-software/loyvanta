# Loyvanta by Zeqhora

App de fidelidad para centro comercial, con tres perfiles: socio, locatario y plaza. Qué es cada uno, qué puede hacer y quién paga está en [docs/perfiles.md](docs/perfiles.md).

## Identidad y compatibilidad

Loyvanta es la plataforma de fidelización de Zeqhora. Su identidad comercial y técnica utiliza el nombre Loyvanta. El dominio y las direcciones de correo de producción están pendientes de validación y configuración.

**Actualización de instalaciones de desarrollo anteriores:** el nuevo contenedor y volumen de PostgreSQL tienen nombres `loyvanta-db` y `loyvanta_db_data`; el volumen anterior no se elimina ni se reutiliza automáticamente. Si contiene datos que necesitas conservar, haz una copia con `pg_dump` antes de detener la instalación antigua, cambia el nombre de la base y restaura en la nueva instalación mediante `pg_restore` o `psql`, según el formato de la copia. No uses `docker compose down -v` sobre la instalación anterior. Actualiza los archivos `.env` locales. Las claves de sesión web/móvil y el slug Expo también cambian: será necesario volver a iniciar sesión; no se borran usuarios ni registros de PostgreSQL.

## Estructura

- `server/` — API (Express + Prisma + PostgreSQL)
- `mobile/` — App móvil (Expo / React Native)
- `web/` — Landing page + portales web (`/miembro`, `/admin`, `/comercio`)

Consulta [Preparación para producción](DEPLOYMENT.md) antes de conectar el servidor a Supabase.

## Desarrollo

Requisitos: Node 22 y Docker (para PostgreSQL).

```bash
# 0. Base de datos (PostgreSQL en Docker)
docker compose up -d db

# 1. Backend
cd server
cp .env.example .env        # ajusta JWT_SECRET
npm install
npx prisma migrate dev      # crea las tablas
npm run prisma:seed         # datos demo
npm run dev

# 2. App móvil
cd mobile
npm install
npm start
# Escanea el QR con Expo Go (mismo WiFi que tu compu)
# Ajusta EXPO_PUBLIC_API_URL en mobile/.env a la IP local de tu compu

# 3. Sitio web
cd web
npm install
npm run dev
```

## Tests

Los tests de la API corren contra una base de datos aparte (`loyvanta_test`) para no tocar tus datos:

```bash
docker compose exec db createdb -U loyvanta loyvanta_test   # solo la primera vez
cd server
npm test
```

### Pruebas end-to-end de la web (Playwright)

`web/e2e/` cubre los flujos de los tres portales (inicio y cierre de sesión, puntos y billetera, registro de compras y folio duplicado, canjes que no se repiten, dashboard y Asistente del admin, permisos por rol). Usan selectores por rol, etiqueta, texto visible o `data-testid`, nunca clases CSS, para sobrevivir a cambios de diseño.

La suite levanta la API en el puerto 4100 contra una base aislada `loyvanta_e2e` (la migra y la vuelve a sembrar con los datos demo en cada corrida, sin `ANTHROPIC_API_KEY` ni Stripe) y la web con `next build && next start` en el puerto 3100:

```bash
cd web
npx playwright install chromium   # solo la primera vez
npm run test:e2e                  # E2E_SKIP_BUILD=1 reutiliza el build existente
```

La base se crea sola si el rol `loyvanta` puede crear bases; si no: `docker compose exec db createdb -U loyvanta loyvanta_e2e`. Otra base: `E2E_DATABASE_URL` (solo se acepta `loyvanta_e2e` local). Nota: el build queda en `web/.next` apuntando a la API de pruebas; vuelve a correr `npm run build` antes de `npm start` local.

GitHub Actions (`.github/workflows/ci.yml`) corre en cada push y PR: tests de la API con PostgreSQL real, pruebas e2e de la web con Playwright, revisión de que las migraciones coinciden con el esquema, lint + build de la web y chequeo de tipos de la app móvil.

## Asistente Loyvanta (agente con IA)

Un asistente en los tres portales (`/miembro`, `/comercio`, `/admin` → "Asistente") que responde preguntas sobre estadísticas y sobre el programa. Corre en el servidor (`server/src/assistant/`) sobre la API de Claude.

- **Tool calling:** 10 herramientas que consultan Postgres (`tools.ts`). Cada rol solo recibe las suyas: el socio ve su cuenta, el locatario su tienda, el admin la plaza en agregado. El usuario sale del token de login, nunca del modelo, y ninguna herramienta devuelve datos personales de otros socios.
- **RAG:** búsqueda BM25 sobre la documentación del programa en `server/knowledge/*.md`, filtrada por rol. Para agregar conocimiento, agrega o edita un `.md`.
- **Costo y latencia:** cada pregunta se guarda en la tabla `AssistantRun` (tokens, cache, costo en USD, latencia del modelo y de las herramientas). El admin los ve en `/admin/dashboard/asistente/metricas` (p50/p95, costo, tasa de error, uso de herramientas).
- **Configuración:** `ANTHROPIC_API_KEY` en `server/.env`. Sin la clave, el asistente muestra "aún no disponible". Opcionales: `ASSISTANT_MODEL`, `ASSISTANT_EFFORT`, `ASSISTANT_RATE_LIMIT`.

### Evals

26 preguntas reales de los tres roles (estadísticas, reglas del programa, privacidad y fuera de tema) contra una base de datos de prueba con valores conocidos (`server/evals/`). Se califica con código: herramienta correcta, cifras correctas y nada de datos personales. Por cada caso se registran costo, latencia, tokens y pasos.

```bash
docker compose exec db createdb -U loyvanta loyvanta_eval   # solo la primera vez
cd server
npm run eval -- --variant baseline --approve-harness    # la primera vez, después de revisar evals/
npm run eval -- --variant baseline
npm run eval:summary                                    # pass rate con IC 95%, p50/p95, costo por pregunta
```

Para comparar un cambio (prompt, modelo o effort), corre otra variante, por ejemplo `ASSISTANT_EFFORT=medium npm run eval -- --variant v1`, y compara con `npm run eval:summary .claude/hillclimb/assistant/v1`. Los tests (`npm test`) usan un modelo simulado, así que CI no necesita clave ni gasta.

## Cambios en la base de datos

1. Edita `server/prisma/schema.prisma`
2. `npx prisma migrate dev --name describe-el-cambio` (genera la migración en `prisma/migrations/`)
3. Sube la migración junto con el cambio. En una base exclusiva de producción se aplica con `npm run prisma:deploy`. El esquema compartido existente requiere establecer y verificar la línea base antes de ejecutar migraciones; ver [Preparación para producción](DEPLOYMENT.md).

## Cuentas demo (solo ambiente local)

Cada plaza es un inquilino aislado (ver [docs/adr-multitenant.md](docs/adr-multitenant.md)). El seed crea dos plazas ficticias: **Plaza Alameda** (`plaza-alameda`) y **Plaza Mirador** (`plaza-mirador`). Los socios eligen su plaza al iniciar sesión; el mismo correo puede tener una cuenta distinta en cada plaza.

| Rol | Ruta | Plaza | Correo | Contraseña |
|---|---|---|---|---|
| Socio (móvil o `/miembro`) | — | Plaza Alameda | `javier@demo.com` | `demo1234` |
| Socio (otra cuenta, otro saldo) | — | Plaza Mirador | `javier@demo.com` | `demo1234` |
| Administración de la plaza | `/admin` | Plaza Alameda | `admin@demo.com` | `demo1234` |
| Administración de la plaza | `/admin` | Plaza Mirador | `admin.mirador@demo.com` | `demo1234` |
| Locatario | `/comercio` | Plaza Alameda | `retailer@demo.com` | `demo1234` |
| Locatario | `/comercio` | Plaza Mirador | `comercio.mirador@demo.com` | `demo1234` |
| Superadministración de la plataforma | `/superadmin` | — | `superadmin@demo.com` | `demo-superadmin-1234` + código TOTP |

El código TOTP de la cuenta demo de superadministración se genera con el secreto de `server/prisma/demoSecrets.ts` (solo para el ambiente local; en producción cada superadministrador configura el suyo en su primer acceso). Para dar de alta plazas fuera del portal: `npm run plaza:create` y `npm run plaza:suspend` (ver [docs/operacion/plazas.md](docs/operacion/plazas.md)).

## Loyvanta Elite (suscripción)

Los socios no pagan nada. Loyvanta Elite es el nombre de los planes que contratan locatarios (Plan Básico y Plan Pro) y plazas (Plan Plaza), con los precios de la página pública (`web/app/components/landing/Pricing.tsx`). Hoy se contratan por cotización. El cobro en línea a locatarios y plazas está construido y apagado: consulta [la decisión](docs/adr-cobro-elite-negocios.md) y [cómo probarlo](docs/operacion/prueba-mercado-pago.md).

La integración con Mercado Pago y Stripe se construyó para cobrar al socio. Ese cobro está cerrado en `server/src/lib/memberBilling.ts`: la API responde 410 al intentar pagar o reanudar. El código se conserva solo para las suscripciones de socios que ya existieran.

Consulta [la decisión y configuración de suscripciones](docs/adr-suscripciones-elite.md) antes de realizar pruebas de integración. La presencia del código no confirma que el proveedor esté habilitado en producción.

## Documentación legal y operación

El [expediente legal](docs/legal/README.md) reúne borradores de privacidad, términos, contrato comercial, recompensas, cancelación, datos y condiciones Elite. Incluye un inventario contrastado con el repositorio y un plan de cierre. Los documentos no son condiciones publicadas ni acreditan implementación; sus campos pendientes deben resolverse y revisarse antes de adoptarlos.
