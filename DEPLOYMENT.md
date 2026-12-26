# Loyvanta by Zeqhora — preparación para producción

## Arquitectura

- Web Next.js y portales de miembro, comercio y administración.
- API Node.js 22 / Express con Prisma y PostgreSQL, publicada en Google Cloud Run (`us-east4`; ver «API en Google Cloud Run (plan actual)»).
- App Expo para iOS y Android.
- Supabase de Zeqhora (proyecto compartido): esquema PostgreSQL privado `loyvanta` y buckets privados de destino `loyvanta-stores`, `loyvanta-promotions` (validar su creación antes de integrar Storage). No exponer el esquema a PostgREST ni usar la cuenta `postgres` en el API.
- Cloudflare: DNS y alojamiento web según la compatibilidad del build. El dominio de producción `loyvanta.com.mx` está registrado y activo (plan DNS Free, confirmado el 22 de diciembre de 2026). Aún no hay registros DNS de aplicación o de correo.

## Estado de seguridad y publicación (22 de diciembre de 2026)

**Bloqueo de lanzamiento:** en el proyecto compartido, el rol NOLOGIN de Loyvanta no tiene acceso directo a las tablas públicas, pero existen tres funciones SECURITY DEFINER ejecutables mediante PUBLIC que operan sobre recursos de Zeqhora. Una conexión SQL externa no debe habilitarse mientras estas capacidades no estén aisladas. El código de producción rechaza las conexiones y la identidad de Storage del proyecto compartido conocido. No revocar permisos globales, cambiar datos ni crear credenciales de acceso en ese proyecto para resolverlo sin una revisión de impacto.

La auditoría encontró **cero filas en las 11 tablas** de Loyvanta. La opción recomendada es inicializar un proyecto Supabase dedicado gratuito, si hay capacidad disponible en PALX. Mantener el esquema y los buckets compartidos existentes intactos hasta que el nuevo ambiente haya pasado las pruebas y se apruebe el retiro por separado. En el nuevo proyecto, crear el esquema privado y el rol de grupo, aplicar las dos migraciones con un operador autorizado (no el runtime) y habilitar RLS y los permisos mínimos de las 11 tablas; comprobar que Prisma haya registrado las migraciones correctamente. No utilizar el script de renombrado del proyecto compartido en una base nueva.

## Proyecto Supabase dedicado (23 de diciembre de 2026)

Loyvanta ya tiene su propio proyecto Supabase, en una cuenta y organización exclusivas (organización «Loyvanta», proyecto `loyvanta`, región us-east-1, PostgreSQL 17). Está separado de Zeqhora y SchoolCoins, y el bloqueo del proyecto compartido no aplica a este.

**Actualización: producción y desarrollo separados.** El proyecto original quedó fuera de uso (estaba vacío). La organización tiene ahora dos proyectos en us-east-1, ambos inicializados con `dedicated-setup.py` y comprobados con `--verify` (17 tablas de la app más `_prisma_migrations`, 9 migraciones, RLS en las 18):

- `loyvanta` (`edagpnwgzstcjnlcgllv`): **solo producción**. Es el que usa `infra/gcp-cloud-run/setup.sh`.
- `loyvanta dev` (`atggjiopwrxdldicimbt`): **solo desarrollo**. Tiene activa la opción de Supabase que habilita RLS en tablas nuevas de `public`; hubo que revocar `EXECUTE` de `public.rls_auto_enable()` a `PUBLIC`, `anon` y `authenticated` para que pasara la verificación.

Toda migración manual se aplica primero en desarrollo y después en producción. Lo que sigue describe la inicialización original:

- **Esquema privado `loyvanta`** con las 13 tablas de la app y `_prisma_migrations` (6 migraciones registradas, sin diferencias con `schema.prisma`). Sin datos: no se cargó seed ni datos de prueba. `public` quedó vacío.
- **Rol de grupo `loyvanta_runtime`** (NOLOGIN, sin BYPASSRLS): `SELECT/INSERT/UPDATE/DELETE` en las 11 tablas base, `SELECT/INSERT/UPDATE` en `FraudAlert` y `SELECT/INSERT` en `FraudAlertEvent`. Sin acceso a `_prisma_migrations` ni a `public`, y sin permiso para crear objetos.
- **RLS activo en las 14 tablas**, con la política `loyvanta_runtime_access` solo para ese rol. `anon` y `authenticated` no tienen ningún permiso. El esquema no está expuesto por la API de datos (solo `public` y `graphql_public`). Los permisos por defecto de `public` para objetos creados por `postgres` ya no se conceden a `anon`/`authenticated`.
- **Asesor de seguridad de Supabase**: sin errores ni advertencias (solo el aviso informativo de `_prisma_migrations` sin política, intencional).
- **Se reproduce** con `python3 infra/supabase/dedicated-setup.py`, que genera una transacción que verifica los permisos y revierte todo si algo no cuadra. Solo para un proyecto nuevo y vacío.

- **Cuenta de conexión `loyvanta_api`**: login que solo hereda `loyvanta_runtime`, `CONNECTION LIMIT 5`, `search_path=loyvanta` y `statement_timeout=15s`. Se creó **sin contraseña** (no puede conectarse hasta que el titular la asigne). Las funciones que cree `postgres` ya no se conceden a PUBLIC por defecto (en todos los esquemas), y el esquema `loyvanta` no debe contener funciones. Una función nueva que deba usar la API de datos de Supabase necesita `GRANT EXECUTE` explícito. Verificable en cualquier momento con `python3 infra/supabase/dedicated-setup.py --verify` (bloque de solo lectura que termina en ROLLBACK).

**Pendiente (lo hace el titular; la contraseña no pasa por chats, el repositorio ni el SQL Editor):**

Con el plan actual (Cloud Run), los pasos 1 a 3 los hace `infra/gcp-cloud-run/setup.sh`: genera la contraseña en Cloud Shell, guarda `DATABASE_URL` en Secret Manager e imprime solo el `ALTER ROLE … PASSWORD 'SCRAM-SHA-256$…'` que el operador pega en el SQL Editor (ver «API en Google Cloud Run (plan actual)»). Los pasos siguientes describen el procedimiento manual equivalente.

1. En tu computadora: `python3 infra/supabase/scram-password.py`. Pide la contraseña sin mostrarla (24+ caracteres ASCII, sin espacios ni acentos, idealmente de un gestor de contraseñas) y escribe un `ALTER ROLE loyvanta_api PASSWORD 'SCRAM-SHA-256$…'`.
2. Pega esa sentencia solo en el SQL Editor del proyecto (nunca entre comillas dobles en una terminal: el `$` se alteraría y la contraseña no funcionaría). **No uses** `CREATE/ALTER ROLE … PASSWORD 'texto'`: el proyecto registra las sentencias DDL (`log_statement = ddl`) y `pg_stat_statements`, y la contraseña quedaría en texto plano en los registros. Con el verificador SCRAM solo queda registrado el verificador.
3. Guardar como secreto de la API (Secret Manager en Cloud Run; o del Worker si se usara Cloudflare Containers) `DATABASE_URL` con el pooler de sesión (puerto 5432), usuario `loyvanta_api.<project-ref>`, `schema=loyvanta` y `sslmode=require` (formato abajo). En producción la API solo acepta el login `loyvanta_api`.
4. Tras el primer despliegue, comprobar a través del pooler `current_setting('search_path')` = `loyvanta` y probar el asistente (usa consultas SQL sin esquema).
5. Las migraciones futuras se aplican con una URL de operador (rol `postgres`) guardada aparte, nunca con la cuenta del runtime. Cada tabla nueva necesita, en la misma entrega, RLS, la política y los permisos mínimos de `loyvanta_runtime`, y su entrada en `GRANTS` de `infra/supabase/dedicated-setup.py`.

### Formulario de contacto de la landing (tabla `Lead`)

- La landing pública envía el formulario «Solicita una demo» a `POST /public/leads` (sin autenticación, validación estricta, campo trampa, aviso de privacidad obligatorio, límite por IP `LEADS_MAX_PER_IP` (5 por defecto) en una ventana de `LEADS_RATE_WINDOW_MS` (1 hora), tope por correo `LEADS_MAX_PER_EMAIL_PER_DAY` (3 al día) y tope global `LEADS_MAX_GLOBAL_PER_HOUR` (200 por hora y por instancia)). La IP nunca se guarda: solo un HMAC con `LEAD_IP_HASH_KEY` (secreto opcional) o, si falta, una clave derivada de `JWT_SECRET`. No hay endpoint de lectura: quién revisa, cómo consultar con una conexión de solo lectura, exportar, purgar a los 12 meses y atender derechos ARCO está en [docs/operacion/leads.md](docs/operacion/leads.md).
- La migración `20261223120000_leads` crea `Lead`. `loyvanta_runtime` solo recibe `INSERT` (la API usa `createMany`, que no pide `RETURNING`), con RLS y la política habitual.
- Para el proyecto ya inicializado, el operador ejecuta [infra/supabase/migrations-manual/20261223120000_lead.sql](infra/supabase/migrations-manual/20261223120000_lead.sql) (rol `postgres`, una transacción idempotente que registra la migración con su checksum y termina con la verificación completa) y después `python3 infra/supabase/dedicated-setup.py --verify`. No se ha ejecutado contra Supabase. Se regenera con `python3 infra/supabase/dedicated-setup.py --incremental 20261223120000_leads`; CI (`infra/supabase/test-dedicated-setup.sh`) comprueba que coincide con el generador, que es idempotente y que deja el mismo esquema que una inicialización completa.
- El origen de la landing es el mismo `CLIENT_URL` (`https://loyvanta.zeqhora.com`), así que CORS no requiere cambios. En Cloud Run, `setup.sh` ya genera y conecta `LEAD_IP_HASH_KEY`; los límites `LEADS_*` se agregan como variables con `gcloud run services update --update-env-vars`. El Worker de Cloudflare (alternativa) pasa `LEADS_MAX_PER_IP`, `LEADS_RATE_WINDOW_MS`, `LEADS_MAX_GLOBAL_PER_HOUR`, `LEADS_MAX_PER_EMAIL_PER_DAY` y `LEAD_IP_HASH_KEY` si se definen.
- **Aviso de privacidad:** el responsable (persona física que opera la marca), el correo para derechos ARCO (hola@loyvanta.com.mx) y el domicilio completo están definidos en `web/app/aviso-de-privacidad/pending.ts`. Falta confirmar con el área legal el plazo de conservación de 12 meses y los proveedores. El buzón debe recibir correo antes de publicar.

### Plazas como inquilinos y superadministración (migración `20261224120000_multitenant`)

Desde esta migración cada plaza es un inquilino aislado: sus socios, saldos, locatarios, cupones, campañas, alertas y métricas no se comparten con otras plazas. Decisión y diseño en [docs/adr-multitenant.md](docs/adr-multitenant.md); operación diaria en [docs/operacion/plazas.md](docs/operacion/plazas.md).

**Orden de despliegue (obligatorio):**

1. **Migración manual en Supabase.** El operador ejecuta [infra/supabase/migrations-manual/20261224120000_multitenant.sql](infra/supabase/migrations-manual/20261224120000_multitenant.sql) con el rol `postgres` (una transacción idempotente que registra la migración con su checksum y termina con la verificación completa) y después `python3 infra/supabase/dedicated-setup.py --verify`. Si ya hay datos, todo queda en la plaza `plaza-principal` (`ACTIVE`). Crea `SuperAdmin` (el runtime: `SELECT/INSERT/UPDATE`) y `SuperAdminAuditLog` (el runtime: **solo `INSERT`**). Se regenera con `python3 infra/supabase/dedicated-setup.py --incremental 20261224120000_multitenant`. No se ha ejecutado contra Supabase.
   Después, el permiso de lectura de `_prisma_migrations` que usa `/ready`: [infra/supabase/migrations-manual/20261225000000_runtime_lee_migraciones.sql](infra/supabase/migrations-manual/20261225000000_runtime_lee_migraciones.sql) (rol `postgres`) y otra vez `--verify`. Sin él, `/ready` de la API nueva responde `MIGRATIONS_UNREADABLE` y ni `setup.sh` ni el despliegue automático le pasan tráfico.
2. **API.** La API nueva necesita las columnas de la migración y la anterior no funciona con ellas, así que se despliega inmediatamente después. Los tokens emitidos antes no tienen plaza ni audiencia y se rechazan: **todas las personas vuelven a iniciar sesión una vez** (socios, locatarios y administración, también en la app móvil).
3. **Web** y, después, una versión de la **app móvil** que pide la plaza. Una app anterior no envía `plazaSlug` y su inicio de sesión responde 400 hasta actualizarla.

**Primer superadministrador en producción** (no hay alta por HTTP):

1. Con la migración aplicada, desde una máquina de operador y con la cadena de conexión de operador de producción en `DATABASE_URL` (nunca la del runtime, que no tiene permiso para crear superadministradores, ni en un archivo del repositorio): `cd server && npm run superadmin:create -- --email <correo> --name "<nombre>" --production`. Sin `--production`, el script se niega a usar una base que no sea local.
2. La contraseña temporal se imprime una sola vez y no queda guardada en claro. Entra a `/superadmin`, escanea el código QR con tu app de autenticación, confirma con un código y elige una contraseña de 12 caracteres o más.
3. Desde el portal se dan de alta las plazas, sus cuentas de administración y sus locatarios. `npm run plaza:create` y `npm run plaza:suspend` quedan como respaldo de operador con las mismas reglas.

RLS por plaza está diseñado pero **no activado** (las políticas siguen siendo `USING (true)` para `loyvanta_runtime`); el aislamiento lo dan la API (consultas acotadas y verificación de la plaza en cada petición) y las llaves foráneas compuestas. Las razones y el pendiente están en el ADR.

Pendiente de endurecer: `sslmode=require` cifra pero no valida el certificado; para validarlo, incluir la CA de Supabase en la imagen y usar `sslrootcert` con `sslaccept=strict`.

## Base de datos (inventario del proyecto compartido)

El esquema privado ya fue creado con 11 tablas y RLS. El rol `loyvanta_runtime` es un rol de grupo NOLOGIN, sin privilegios sobre tablas de Zeqhora. No crear una cuenta de conexión en el proyecto compartido mientras siga el bloqueo de seguridad. En un proyecto dedicado y auditado, crear una cuenta de conexión restringida que herede únicamente el rol de grupo y guardar su contraseña en el almacén de secretos del entorno del API. No subir credenciales al repositorio ni compartirlas en archivos o mensajes.

El entorno de producción requiere `DATABASE_URL` con el pooler de sesión de Supabase (5432), esquema `loyvanta` y SSL obligatorio. Formato ilustrativo (no contiene credenciales):

```
postgresql://<login>.<project-ref>:<password>@<session-pooler>:5432/postgres?schema=loyvanta&sslmode=require&connection_limit=2&pool_timeout=10
```

`connection_limit=2` por instancia: `loyvanta_api` admite 5 conexiones; en Cloud Run la API corre en una sola instancia (`--max-instances 1`), así que incluso durante un despliegue, con la revisión anterior y la nueva a la vez, son 4 conexiones y queda una libre. En Cloudflare Containers (alternativa) serían 2 instancias × 2. El Worker añade `connection_limit=2` y `pool_timeout=10` si faltan y no arranca el contenedor si `connection_limit` no es 1 o 2.

**No ejecutar** `prisma migrate dev`, `prisma db push`, `prisma migrate deploy`, el seed, tests o evaluaciones contra el proyecto compartido sin un plan de migración revisado. Las tablas existentes se crearon previamente. Auditoría de solo lectura (21 de diciembre de 2026): las dos migraciones del repositorio coinciden con las 11 tablas, 121 columnas, 22 restricciones y 30 índices del esquema privado. No existe historial `_prisma_migrations`. Falta establecer la línea base de Prisma sin recrear tablas o tocar `public`. Seed, pruebas y evaluaciones están restringidos a las bases locales `loyvanta`, `loyvanta_test` y `loyvanta_eval`.

### Cambio de identidad técnica

El cambio de nombre del esquema, rol y políticas se realiza con el archivo operativo [infra/supabase/rename-loyvanta.sql](infra/supabase/rename-loyvanta.sql), solo en el proyecto compartido de Zeqhora, después de validar dependencias y antes de desplegar la nueva API. El archivo no es una migración Prisma para la base local. Conserva los identificadores de objetos de PostgreSQL, los registros y los privilegios existentes; aborta si detecta un estado inesperado. Verificar el aislamiento de `loyvanta`, los permisos efectivos y las 11 tablas tras su ejecución.

Los buckets originales están vacíos según auditoría; crear los nuevos buckets privados por Dashboard o API de Storage con límite de 5 MiB y tipos JPEG, PNG y WebP. No editar directamente los registros de `storage.buckets` para renombrar buckets. Verificar los objetos y permisos antes de cualquier retiro de los buckets anteriores.

### Línea base del esquema compartido (no ejecutar mientras exista el bloqueo)

Solo desde un entorno de migraciones autorizado, con una credencial de administración del esquema privado (no la credencial del runtime), confirmar la URL de conexión y volver a comparar el esquema antes de marcar las migraciones como aplicadas:

```sh
npx prisma migrate diff --from-schema-datasource prisma/schema.prisma --to-schema-datamodel prisma/schema.prisma --exit-code
npx prisma migrate resolve --applied 20261110024725_init
npx prisma migrate resolve --applied 20261110025254_assistant_runs
npx prisma migrate status
```

Detenerse si hay diferencias o si se detectan cambios concurrentes. No usar `migrate deploy` hasta completar y verificar la línea base. Guardar la URL de migraciones por separado de `DATABASE_URL` del runtime.

Las migraciones posteriores a la línea base (`20261222203910_points_multiplier`, `20261222230000_fraud_alerts` y `20261223010000_fraud_alert_events`) sí cambian el esquema y se aplican después, con el mismo entorno autorizado. La segunda crea la tabla `FraudAlert` (alertas antifraude, solo identificadores y cifras): habilitar RLS en ella y conceder a `loyvanta_runtime` únicamente `SELECT`, `INSERT` y `UPDATE`, igual que en las demás tablas del runtime. La tercera crea `FraudAlertEvent` (bitácora de quién marcó o reabrió cada alerta; solo se insertan filas): habilitar RLS y conceder a `loyvanta_runtime` únicamente `SELECT` e `INSERT`.

Los límites diarios antifraude de compras se miden en pesos gastados por socio y se configuran con `PURCHASE_MXN_DAILY_LIMIT_PER_STORE` (150000 por defecto), `PURCHASE_MXN_DAILY_LIMIT_PER_MEMBER` (300000) y `PURCHASES_DAILY_LIMIT_PER_STORE` (10); ver `server/.env.example`. El límite por tienda no debe quedar por debajo de 100000, el ticket máximo que acepta la caja. Las variables anteriores `PURCHASE_POINTS_DAILY_LIMIT_*` ya no se leen.

## Alternativa anterior: Render Free (no es el plan actual)

El plan vigente para la API es Google Cloud Run (sección «API en Google Cloud Run (plan actual)»). Render se conserva solo como alternativa documentada; si se usara, ajustar `connection_limit` al número de instancias. El archivo [render.yaml](render.yaml) define un único Web Service Docker en el plan Free, sin disco, bases adicionales ni despliegues automáticos. La imagen ya usa Node.js 22. Render genera un JWT secreto y deja el resto de las credenciales para introducir en su propia configuración protegida. No aplicar el Blueprint hasta disponer de un proyecto Supabase dedicado y auditado, una cuenta de conexión restringida y la identidad de Storage. Confirmar que el importe que muestra Render es $0 antes de aceptar; si pide un plan de pago, detenerse. Render Free puede suspenderse por inactividad y no es una garantía de servicio comercial.

1. Reservar el origen HTTPS de Pages para `CLIENT_URL`; no usar comodines ni dominios inventados.
2. Conectar solo el repositorio privado Loyvanta a Render y seleccionar el Blueprint de `master`. Mantener despliegues automáticos desactivados.
3. Introducir los valores en Render: `DATABASE_URL`, `CLIENT_URL` y las cinco variables de Storage del proyecto separado. No pegar secretos en GitHub o chats.
4. Verificar `/health` y `/ready` (la segunda solo comprueba lectura de PostgreSQL). Realizar una prueba de carga/lectura de Storage con imagen sin datos sensibles y verificar aislamiento de los roles antes de publicar.
5. Confirmar el origen público HTTPS de la API, configurar la exportación de Pages y restringir el acceso al portal de pruebas. No cargar clientes reales, habilitar Stripe ni publicar como producto comercial hasta completar las pruebas de extremo a extremo.

## Dominio y correo institucional

- Dominio registrado: `loyvanta.com.mx`; DNS administrado exclusivamente en su zona de Cloudflare. No modificar las zonas de SchoolCoins ni Zeqhora.
- Origen web previsto: `https://loyvanta.com.mx`; `www.loyvanta.com.mx` será redirigido al dominio principal después de que se configure el sitio. API: usar el origen HTTPS real del hosting, y opcionalmente `api.loyvanta.com.mx` solo después de verificar soporte de dominio personalizado, TLS y el servicio.
- Correo previsto: `hola@loyvanta.com.mx` y alias `soporte@loyvanta.com.mx`. Zoho Mail ofrece una modalidad gratuita para un dominio; completar el alta con el titular, verificar el dominio y copiar exclusivamente los registros de verificación, MX, SPF y DKIM que indique su consola. Agregar DMARC y comprobar envío/recepción antes de usar la dirección para servicios. No mezclar los MX de Zoho con Cloudflare Email Routing ni contratar otro plan sin autorización.
- Ninguno de los hosts web/API ni los buzones previstos se considera operativo hasta tener comprobaciones reales de HTTPS y correo. La compra del dominio no crea automáticamente el alojamiento ni el buzón.

## Publicación temporal de la landing (23 de diciembre de 2026)

- Por indicación del titular, la landing se publica en `https://loyvanta.zeqhora.com` mientras se prepara `loyvanta.com.mx`. Excepción única en la zona de Zeqhora: un registro CNAME `loyvanta` → `loyvanta.pages.dev` (proxied). No se modificó ningún otro registro ni el proyecto Pages `zeqhora`.
- Proyecto Cloudflare Pages propio: `loyvanta` (`loyvanta.pages.dev`), conectado a **PALX-software/loyvanta**, directorio `web`, salida `out`, variables `LOYVANTA_STATIC_EXPORT=1`, `NODE_VERSION=22` y `NEXT_PUBLIC_API_URL=https://api.loyvanta.com.mx` (origen previsto; la API aún no está desplegada, así que los portales no pueden iniciar sesión).
- Rama de producción: `master` (cada integración a `master` se publica sola).
- Ningún dato de Loyvanta se comparte con Zeqhora: es solo un nombre de host para archivos estáticos.

## Cloudflare Pages y API

Configurar el proyecto Pages conectado al repositorio **PALX-software/loyvanta**, cuando se autorice la publicación:

| Ajuste | Valor |
|---|---|
| Rama de producción | `master` |
| Directorio raíz | `web` |
| Comando de compilación | `npm run build && node scripts/verify-static-export.mjs` |
| Directorio de salida | `out` |
| Node | 22 (`NODE_VERSION=22`) |
| `LOYVANTA_STATIC_EXPORT` | `1` |
| `NEXT_PUBLIC_API_URL` | Origen HTTPS del API real, sin barra final |
| `LOYVANTA_PUBLIC_RELEASE` | Opcional. En Cloudflare Pages no hace falta: la rama `master` ya se trata como producción. Sirve para marcar como producción un build fuera de Pages. |
| `LOYVANTA_ALLOW_PENDING_PRIVACY` | **No definir.** `1` permite publicar a propósito con datos pendientes en el Aviso de privacidad; solo con autorización expresa del responsable. |

**El Aviso de privacidad bloquea la publicación por omisión.** `npm run build` (script `postbuild`, cuando `LOYVANTA_STATIC_EXPORT=1`) y `scripts/verify-static-export.mjs` fallan si la exportación contiene «[correo de privacidad pendiente]» o «[domicilio pendiente]» cuando el build es de producción:

- en Cloudflare Pages, cuando `CF_PAGES` está definida y `CF_PAGES_BRANCH` es `master` (Pages define ambas variables solo);
- en cualquier entorno, con `LOYVANTA_PUBLIC_RELEASE=1`.

El correo y el domicilio ya están completos, así que el despliegue de `master` ya no se bloquea por este motivo. Si alguien vuelve a poner los marcadores, el despliegue fallará de nuevo. La única forma de saltarse el bloqueo es `LOYVANTA_ALLOW_PENDING_PRIVACY=1`, que no debe definirse.

La compilación falla si el origen HTTPS no está configurado. El build convencional de Next.js sigue disponible sin `LOYVANTA_STATIC_EXPORT`. No añadir secretos al entorno público del frontend. Los portales estáticos no contienen información privada de los usuarios; los datos se solicitan al API, que debe seguir verificando autorización por rol y plaza. Restringir el acceso al ambiente de prueba antes de usar usuarios reales.

La API dispone de un contenedor Node.js 22 / Prisma que se puede construir desde `server` con `docker build -t loyvanta-api .`. La imagen no incluye credenciales y ejecuta un usuario no privilegiado. Necesita variables de producción y configurar `IMAGE_STORAGE=supabase` o `IMAGE_STORAGE=disabled` para alojamiento con disco efímero. Solo se admite `IMAGE_STORAGE=local` en producción si se declara `LOCAL_UPLOADS_PERSISTENT=true` y se monta realmente el volumen en `/app/uploads`. Para el primer lanzamiento en Cloud Run se usará `IMAGE_STORAGE=disabled`: la API arranca sin almacenamiento de imágenes, `POST /admin/plaza/upload` y `POST /retailer/upload` responden 503 ("La carga de imágenes aún no está disponible") antes de leer el archivo, `/uploads/*` responde 404 y `/health` devuelve `imageUploads: false`. Los comercios y la plaza se pueden guardar sin logo ni portada. Las imágenes se activarán después con Supabase Storage según `infra/supabase/storage-setup.md`. Si `IMAGE_STORAGE` falta o tiene un valor desconocido, el arranque en producción falla; `disabled` nunca es el valor por omisión. El endpoint `/health` comprueba el proceso y `/ready` la conexión a PostgreSQL. CI comprueba únicamente el arranque de la imagen, sin conectarse a Supabase. La API se publicará en Google Cloud Run (sección «API en Google Cloud Run (plan actual)»). Cloudflare Containers queda como alternativa no usada por ahora (requiere Workers Paid, que no se activará). Ni el script de Cloud Run en el repositorio, ni la configuración de Cloudflare, ni el Blueprint alternativo de Render crean recursos por sí solos ni demuestran que la API esté desplegada.

### Orden de despliegue: primero la API, después la web

La web identifica los errores de la API por su campo `code` (`FORBIDDEN`, `STORE_INACTIVE`, `TICKET_DUPLICATE`, `BALANCE_LIMIT`, `IDEMPOTENCY_MISMATCH`, `DAILY_LIMIT`, `COUPON_EXPIRED`, `VALIDATION_ERROR`), no por el texto. Una API anterior no envía esos códigos: con ella, la pantalla de compras del comercio cierra la sesión ante «Comercio inactivo» y muestra los rechazos como «sin confirmar». Por eso:

1. Despliega primero la API y comprueba que todas sus instancias ya responden con `code` (por ejemplo, un 403 de otro rol debe traer `"code":"FORBIDDEN"`).
2. Después integra o publica la web.

Mientras la API no esté publicada, los portales no funcionan con ninguna versión, así que la primera publicación no tiene este problema. Solo `isSessionRejected` acepta temporalmente el texto «Forbidden» de la API anterior.

Con la migración de plazas el orden completo es: migración manual en Supabase → API → web → app móvil (ver «Plazas como inquilinos y superadministración»).

## API en Google Cloud Run (plan actual)

La API (`server/`, la misma imagen de `server/Dockerfile` que prueba el job `api-container` de CI) se publica en **Google Cloud Run**, región `us-east4` (Virginia, nivel de precios 1, cerca del pooler de Supabase en us-east-1). Cloudflare Containers no se usa por ahora porque requiere Workers Paid. Guía paso a paso para el titular: [infra/gcp-cloud-run/README.md](infra/gcp-cloud-run/README.md). Nada de esto está desplegado todavía: el script está en el repositorio, pero solo crea recursos cuando el titular lo corre en Cloud Shell.

**Arquitectura**

- `infra/gcp-cloud-run/setup.sh PROJECT_ID [REGION]` (idempotente) habilita Cloud Run, Cloud Build, Secret Manager y Artifact Registry; genera en Cloud Shell la contraseña de `loyvanta_api` (48 hex), `JWT_SECRET` (64 caracteres), `LEAD_IP_HASH_KEY` y `TOTP_ENCRYPTION_KEY` (64 caracteres, cifra el segundo factor de la superadministración), y los guarda en Secret Manager (`loyvanta-database-url`, `loyvanta-jwt-secret`, `loyvanta-lead-ip-hash-key`, `loyvanta-totp-key`) por stdin, sin imprimirlos ni escribirlos a disco. Solo imprime el verificador SCRAM-SHA-256 de la contraseña, justo después de guardarla y antes de cualquier otro paso. Si `gcloud` falla al consultar versiones, el script se detiene sin generar ni desplegar nada.
- Estado de la contraseña en anotaciones del secreto `loyvanta-database-url`: `loyvanta-db-pending=<versión>` (generada, verificador aún sin confirmar) y `loyvanta-db-confirmed=<versión>` (la API ya conectó con ella). Mientras haya una pendiente, los despliegues normales usan la confirmada.
- Cuentas de servicio dedicadas: `loyvanta-api@<proyecto>.iam.gserviceaccount.com` (la API) con `roles/secretmanager.secretAccessor` solo sobre esos secretos y sin roles de proyecto; `loyvanta-build@…` (la compilación, `--build-service-account`) con `roles/run.builder`, que reúne leer las fuentes subidas a Cloud Storage, escribir la imagen en Artifact Registry y escribir registros. La cuenta de cómputo predeterminada no se modifica.
- `gcloud run deploy loyvanta-api --source server` compila `server/Dockerfile` con Cloud Build (contexto `server/`, el mismo de CI; `server/.gcloudignore` limita lo que se sube a lo que usa la imagen y excluye `.env*` y llaves) y guarda la imagen en Artifact Registry (`<región>-docker.pkg.dev/<proyecto>/loyvanta/loyvanta-api`). Una política de limpieza del repositorio conserva las últimas 3 imágenes y las etiquetadas `en-servicio`, `anterior` y `latest` (la imagen en servicio y la anterior nunca se borran aunque fallen varias candidatas seguidas), y borra el resto.
- Servicio: acceso público (`--allow-unauthenticated`; la API hace su propia autenticación), `--min-instances 0`, `--max-instances 1`, `--concurrency 40`, 1 vCPU, 512 MiB, `--timeout 60`, puerto 8080 (Cloud Run fija `PORT=8080` y la API escucha en `process.env.PORT`), CPU solo durante las peticiones y *startup CPU boost*.
- Variables: `NODE_ENV=production`, `IMAGE_STORAGE=disabled` y `CLIENT_URL` (por omisión `https://loyvanta.zeqhora.com`; con `LOYVANTA_CLIENT_URL=<origen>` se cambia, y si el servicio ya tiene otro valor el script lo conserva salvo que se defina esa variable). Secretos `DATABASE_URL`, `JWT_SECRET`, `LEAD_IP_HASH_KEY` y `TOTP_ENCRYPTION_KEY` con **versión fija**. La API de la rama multitenant no arranca en producción sin `TOTP_ENCRYPTION_KEY`: correr `setup.sh` (crea `loyvanta-totp-key` si falta) antes de desplegarla. Esa llave no se rota con `--rotate`: cambiarla obliga a cada superadministrador a configurar de nuevo su TOTP. Se aplican con `--update-*`, así que volver a correr el script conserva secretos y variables agregados después (Mercado Pago, Stripe, `CORS_ALLOWED_ORIGINS`, límites).
- `DATABASE_URL`: `postgresql://loyvanta_api.edagpnwgzstcjnlcgllv:<contraseña>@aws-2-us-east-1.pooler.supabase.com:5432/postgres?sslmode=require&schema=loyvanta&connection_limit=2&pool_timeout=10`. Pasa la validación de producción de la API (login `loyvanta_api`, SSL, `schema=loyvanta`).
- **`/ready`** consulta la base y comprueba que `_prisma_migrations` tenga, terminadas y sin revertir, todas las migraciones que trae la imagen (`server/prisma/migrations`, copiadas a la imagen; `server/src/lib/migrationStatus.ts`). Migraciones de más en la base no bloquean (se publica primero el esquema compatible y después el código). Responde `{"ok":true}` o 503 con `{"ok":false,"code":…}` (`DATABASE_UNAVAILABLE`, `MIGRATIONS_PENDING`, `MIGRATIONS_UNREADABLE`, `MIGRATIONS_UNKNOWN`), sin nombres de migraciones. Guarda el resultado 5 s (las peticiones simultáneas comparten una consulta), para que nadie agote las conexiones llamándolo en ráfaga. `/health` no toca la base.
- **IP del cliente:** el Google Front End de Cloud Run agrega la IP real del cliente al final de `X-Forwarded-For` (lo que envíe el cliente queda a la izquierda). Con `trust proxy` = 1 en producción, `req.ip` es esa última entrada y los límites por IP (inicio de sesión, registro, leads) no se pueden evadir falsificando el encabezado (prueba `server/test/cloudRunProxy.test.ts`). Requisitos:
  - El registro DNS de un dominio propio para la API debe estar en Cloudflare **sin proxy (nube gris)**. Con la nube naranja, la última entrada sería una IP de Cloudflare compartida por muchos usuarios: el límite por IP bloquearía el inicio de sesión de todos a la vez.
  - Si se pone un balanceador HTTPS externo delante, este agrega su IP al final: subir `trust proxy` a 2 en `server/src/app.ts` y desplegar con `--ingress internal-and-cloud-load-balancing`, para que nadie llegue directo a la URL `run.app` con un encabezado falsificado.
- **Apagado:** Cloud Run envía SIGTERM y espera 10 s antes de SIGKILL. La API deja de aceptar conexiones, termina las peticiones en curso, cierra Prisma y sale; si tarda más de 8 s, sale forzada (`server/src/lib/shutdown.ts`).

**Costos (nivel gratuito).** Con poco tráfico, Loyvanta suele quedar en el nivel gratuito. Con cobro por petición, Cloud Run incluye cada mes 2 millones de peticiones, 180,000 vCPU-segundos y 360,000 GiB-segundos por cuenta de facturación (página de precios consultada en diciembre de 2026), y con `min-instances 0` no cobra mientras no hay tráfico. Artifact Registry incluye ~0.5 GB (de ahí la limpieza a 3 imágenes), Secret Manager 6 versiones de secretos activas y 10,000 accesos al mes (la API usa 3 versiones; cada rotación suma una hasta que se destruye la anterior) y Cloud Build minutos de compilación gratuitos. **Google puede cambiar estas condiciones:** revisar <https://cloud.google.com/run/pricing> y configurar una alerta de presupuesto de $1 USD (README del script).

**Arranque en frío.** Sin instancias mínimas, la primera petición después de un rato sin tráfico arranca un contenedor (Node + Prisma): tarda unos segundos; las siguientes son normales. Si molesta, `--min-instances 1` lo elimina, pero la instancia ociosa se cobra y probablemente sale del nivel gratuito.

**Límite de conexiones.** `loyvanta_api` tiene `CONNECTION LIMIT 5`. Una instancia × `connection_limit=2` = 2; durante un despliegue conviven por un momento la revisión anterior y la nueva (4 ≤ 5), y queda una libre para diagnóstico. Una instancia con `--concurrency 40` atiende el tráfico de lanzamiento; las peticiones esperan hasta `pool_timeout=10` s por una conexión libre antes de fallar. No subir `--max-instances` ni `connection_limit` sin subir antes el límite del rol (con 2 instancias, el solape de un despliegue llegaría a 8). Los límites en memoria también cuentan con una sola instancia: los de inicio de sesión y el de cambio de contraseña (`PASSWORD_CHANGE_MAX_ATTEMPTS`, 10 intentos cada 15 minutos por cuenta) son **por instancia**. Con `--max-instances 1` equivalen a un límite global; con más instancias se multiplicarían y habría que moverlos a un almacén compartido.

**CORS / `CLIENT_URL`.** Solo `CLIENT_URL` (por omisión `https://loyvanta.zeqhora.com`) puede hacer peticiones desde el navegador. Para orígenes adicionales (por ejemplo, el `*.pages.dev` de prueba o `https://loyvanta.com.mx`), la API lee `CORS_ALLOWED_ORIGINS` (orígenes HTTPS sin ruta, separados por comas): `gcloud run services update loyvanta-api --region us-east4 --update-env-vars '^;^CORS_ALLOWED_ORIGINS=https://a.example,https://b.example'` (`^;^` cambia el separador de gcloud para poder usar comas en el valor). La app móvil no envía `Origin` y no depende de CORS.

**Rotar secretos.** `setup.sh ID us-east4 --rotate db|jwt|lead-ip|all` crea una versión nueva sin mostrarla; la revisión en servicio sigue con la versión fijada. Contraseña de la base:
1. `--rotate db` imprime el verificador nuevo, marca la versión como pendiente y no despliega.
2. El operador aplica el `ALTER ROLE` e **inmediatamente** se corre `setup.sh ID us-east4 --confirm-db-applied` (desde el `ALTER ROLE`, la revisión en servicio ya no puede abrir conexiones nuevas).
3. El script despliega una revisión candidata **sin tráfico** (`--no-traffic --tag candidata`), comprueba `<url-candidata>/ready` y solo si responde `{"ok":true}` pasa el tráfico (`update-traffic --to-latest`) y marca la versión como confirmada. Si falla, no mueve el tráfico, quita la etiqueta y explica qué revisar (si el código es `MIGRATIONS_PENDING` o `MIGRATIONS_UNREADABLE`, la contraseña sí funciona y lo que falta es la migración o el permiso de lectura).
4. Destruir la versión anterior en Secret Manager.

Si el verificador se pierde antes de aplicarse, no se puede recuperar (el script no conserva la contraseña): correr `--rotate db` otra vez. Rotar `jwt` cierra todas las sesiones. Mercado Pago y Stripe se rotan agregando una versión (`gcloud secrets versions add <secreto> --data-file=-` con `read -rs`) y actualizando el número en `--update-secrets`.

**Orden de despliegue**

1. Correr `setup.sh ID us-east4`: guarda los secretos, imprime el verificador y se detiene. El operador aplica `ALTER ROLE loyvanta_api PASSWORD '<verificador>'` en el SQL Editor del proyecto Supabase de Loyvanta.
2. En cuanto el operador confirme, correr `setup.sh ID us-east4 --confirm-db-applied`: compila, despliega, comprueba `/ready` y marca la contraseña como confirmada; imprime la URL (`https://loyvanta-api-….run.app`). Sin `--confirm-db-applied` la primera instalación no despliega.
3. Comprobar `curl -fsS <URL>/health` (`{"ok":true,"imageUploads":false}`), `curl -fsS <URL>/ready` (`{"ok":true}`) y un envío real de `POST <URL>/public/leads` desde la landing (o con `curl` y datos de prueba; borrar la fila de prueba después). Un 403 de otro rol debe traer `"code":"FORBIDDEN"`.
4. En Cloudflare Pages, poner `NEXT_PUBLIC_API_URL` = URL de Cloud Run, **sin barra final** (o `https://api.loyvanta.com.mx` cuando se mapee el dominio).
5. Volver a desplegar la web en Pages (las variables `NEXT_PUBLIC_*` se fijan al compilar; sin redeploy la web sigue apuntando a la URL anterior).

**Dominio propio (después).** `api.loyvanta.com.mx` se puede mapear con los mapeos de dominio de Cloud Run (no disponibles en todas las regiones) o con un balanceador. En Cloudflare, el registro DNS va **sin proxy (nube gris)**; con balanceador, aplicar `trust proxy` = 2 e `--ingress internal-and-cloud-load-balancing` (ver «IP del cliente»). Mientras tanto se usa la URL `*.run.app`, que ya tiene HTTPS.

**Despliegue automático (GitHub Actions).** Pasos para el titular en la sección «Despliegue automático» de [infra/gcp-cloud-run/README.md](infra/gcp-cloud-run/README.md). Nada de esto está activo hasta que el flujo llegue a `master` y el titular siga, en orden: (1) aplicar `20261225000000_runtime_lee_migraciones.sql` y `--verify`; (2) `setup.sh` sin opciones; (3) `setup-github-deploy.sh loyvanta-518615 us-east4 --repository-id 1332520148` (ID de `PALX-software/loyvanta`; se comprueba con `gh api repos/PALX-software/loyvanta --jq .id`, antes `gh auth login` si hace falta; el script rechaza un ID vacío); (4) environment `production` con revisores obligatorios, sin bypass de administradores y solo `master`; (5) variables del repositorio, `GCP_WIF_PROVIDER` al final (en cuanto existe, el flujo queda activo); (6) probar con Run workflow. Si en el environment no aparece «Required reviewers», no se crean las variables.

- **Disparo:** `.github/workflows/deploy-api.yml` corre con `workflow_run` cuando CI termina con éxito en un push a `master`, o con `workflow_dispatch` en `master` (comprueba que CI pasó en ese commit). Despliega el `head_sha` que probó CI, solo si sigue siendo la punta de `master`. `concurrency` sin cancelar el despliegue en curso.
- **Aprobación:** el job usa el environment `production` con revisores obligatorios, sin bypass de administradores y solo la rama `master`. «Prevent self-review» solo con dos o más personas que aprueban; con una sola, esa persona es la revisora obligatoria y puede aprobar sus propios cambios. La imagen se compila antes de obtener credenciales de Google Cloud.
- **Identidad:** Workload Identity Federation, sin llaves. Proveedor OIDC `loyvanta-deploy` del pool `github-actions` (pool exclusivo: el script se detiene si tiene otros proveedores, también en estado DELETED; restaura el propio si estaba borrado) con condición `assertion.repository_id == '1332520148'` (o `assertion.repository == 'PALX-software/loyvanta'` si no se dio el ID) `&& assertion.ref == 'refs/heads/master' && assertion.environment == 'production' && assertion.workflow_ref.endsWith('/.github/workflows/deploy-api.yml@refs/heads/master')`. `roles/iam.workloadIdentityUser` sobre `loyvanta-deployer@` solo para el `principalSet` del repositorio (el script quita cualquier otra identidad con ese rol o con `serviceAccountTokenCreator`, y se detiene si la política de la cuenta tiene cualquier otro permiso: dueño, administración de llaves, `serviceAccountUser`…).
- **Permisos de `loyvanta-deployer@` (solo a nivel de recurso):** `roles/run.developer` en el servicio `loyvanta-api`; `roles/iam.serviceAccountUser` en `loyvanta-api@`; `roles/artifactregistry.writer` en el repositorio `loyvanta`. Sin roles de proyecto, sin Secret Manager y sin Cloud Build (la imagen se compila en el runner con `docker build`; Cloud Build exigiría `cloudbuild.builds.editor` a nivel de proyecto y actuar como `loyvanta-build@`). Permisos del token de GitHub: `contents: read`, `id-token: write` y `actions: read` (solo para comprobar CI en un disparo manual). Acciones fijadas por SHA de commit.
- **Despliegue (`infra/gcp-cloud-run/deploy-api.sh`):** `gcloud run deploy --image <imagen>@sha256:… --revision-suffix ci-<fecha>-<aleatorio> --no-traffic --tag candidata-ci` (solo la imagen y el nombre de la revisión: conserva secretos con versión fija, variables, cuenta y límites de `setup.sh`); espera `{"ok":true}` en `/ready` de la URL de la etiqueta; luego `update-traffic --to-revisions <candidata>=100`, confirma con `services describe` que la candidata tiene el 100 %, vuelve a comprobar `/ready` del servicio y, si algo falla, regresa el tráfico a la revisión anterior. La etiqueta `candidata-ci` (URL pública directa a la revisión) se quita al salir siempre, también si falla. Si la última revisión creada no recibe tráfico y no se llama `loyvanta-api-ci-…` (p. ej. una candidata de `setup.sh` con contraseña pendiente o un despliegue manual sin tráfico), no despliega para no heredar esa configuración; una revisión del flujo sin tráfico (candidata fallida o reversión a mano con «Administrar tráfico») no lo bloquea. Marca la imagen con `en-servicio` y la anterior con `anterior`.
- **`setup.sh` también comprueba antes de pasar tráfico:** con el servicio ya creado, todo despliegue de `setup.sh` (no solo el de una contraseña nueva) es una candidata `--no-traffic --tag candidata`; pasa el tráfico solo si su `/ready` responde `{"ok":true}` y, si falla, quita la etiqueta y explica el código.
- **Lectura de `_prisma_migrations` (base):** el runtime solo tiene `SELECT (migration_name, finished_at, rolled_back_at)` con la política `loyvanta_runtime_read_migrations` (`FOR SELECT`); sin checksum, sin `logs` (pueden traer texto de errores) y sin escritura. Se agrega a un proyecto ya inicializado con [infra/supabase/migrations-manual/20261225000000_runtime_lee_migraciones.sql](infra/supabase/migrations-manual/20261225000000_runtime_lee_migraciones.sql) (`dedicated-setup.py --migrations-read`); `--verify` acepta solo ese acceso exacto o ninguno. No se ha ejecutado contra Supabase. Se eligió sobre alternativas sin permiso nuevo (comparar el catálogo de columnas con el esquema esperado) porque solo `_prisma_migrations` dice qué migraciones terminaron, y la lectura de tres columnas de metadatos no expone datos de clientes.
- **Manual:** migraciones de la base (antes de aprobar el despliegue que las necesita), rotación de secretos y cambios de configuración del servicio siguen con el operador y `setup.sh`.

**Reversión.** Cloud Run → `loyvanta-api` → Revisiones → «Administrar tráfico» y mandar el 100 % a la revisión anterior (o `gcloud run services update-traffic loyvanta-api --region us-east4 --to-revisions <revisión>=100`, con el nombre que muestra el resumen del job de despliegue). Para que el código no se vuelva a publicar, revertir también el commit en `master` (botón **Revert** del PR fusionado en GitHub); el despliegue automático siguiente no se bloquea por la reversión. Las migraciones de base de datos no se revierten con esto. **Cuidado con las rotaciones de contraseña:** una revisión desplegada antes de un `--rotate db` confirmado usa la contraseña anterior, que la base ya no acepta; si se le manda tráfico, `/ready` fallará y la API no podrá conectarse. Para volver a un código anterior después de una rotación, desplegar ese código con el script (usa la versión confirmada) en lugar de reactivar la revisión vieja. Además, la limpieza de Artifact Registry solo conserva las últimas 3 imágenes más la que está en servicio y la anterior: una revisión más antigua puede no tener imagen para arrancar.

## Alternativa no usada por ahora: API en Cloudflare Containers

> No es el plan actual (requiere Workers Paid). Se conserva la configuración de `infra/cloudflare-api` por si se retoma.

El Worker de [infra/cloudflare-api](infra/cloudflare-api/README.md) (`loyvanta-api`) arranca la imagen de `server/Dockerfile` en Cloudflare Containers (política `durable_object`, dos instancias `basic`) y le reenvía el tráfico. No cambia el código de la API. Nada de esto está desplegado todavía.

**Requisito:** plan Workers Paid en la cuenta de Cloudflare de Loyvanta (Containers no está en el plan gratuito). La zona `loyvanta.com.mx` debe estar en la misma cuenta para el dominio propio.

**Workers Builds** (Workers & Pages → crear Worker desde Git → PALX-software/loyvanta):

| Ajuste | Valor |
|---|---|
| Nombre del Worker | `loyvanta-api` (debe coincidir con `wrangler.jsonc`) |
| Rama de producción | `master` |
| Directorio raíz | `infra/cloudflare-api` |
| Comando de compilación | vacío (Workers Builds instala las dependencias del `package.json`) |
| Comando de despliegue | `npx wrangler deploy` |
| Builds de ramas que no son de producción | desactivados (`wrangler versions upload` no actualiza contenedores ni da URL de versión con Durable Objects) |
| Rutas a vigilar | `infra/cloudflare-api/*` y `server/*` |

El Dockerfile está fuera del directorio raíz (`../../server/Dockerfile`). Si Workers Builds no pudiera leerlo, usar directorio raíz `/`, comando de compilación `npm ci --prefix infra/cloudflare-api` y despliegue `cd infra/cloudflare-api && npx wrangler deploy`.

**Secretos** (solo nombres; se cargan en Settings → Variables and Secrets del Worker o con `npx wrangler secret put <NOMBRE>`, nunca en el repositorio ni en chats):

- Requeridos: `DATABASE_URL`, `JWT_SECRET`. `wrangler.jsonc` no usa `secrets.required`: haría fallar el primer despliegue de Workers Builds, porque los secretos solo se pueden cargar en un Worker que ya existe. Primer despliegue: (1) conectar Workers Builds y dejar que despliegue; (2) mientras falten los secretos o la configuración sea inválida, el Worker responde 503 «configuración incompleta» (sin nombres ni valores) y el contenedor nunca arranca; (3) cargar los secretos en el panel o con `npx wrangler secret put <NOMBRE>`, que crea una versión nueva con efecto inmediato; (4) comprobar `/health` y `/ready`. Los secretos se conservan en los despliegues siguientes.
- Opcionales, solo se pasan al contenedor si existen: `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `ANTHROPIC_API_KEY`, y los de Storage (`LOYVANTA_STORAGE_EMAIL`, `LOYVANTA_STORAGE_PASSWORD`) cuando se use `IMAGE_STORAGE=supabase`.
- Variables no secretas en `wrangler.jsonc`: `NODE_ENV=production`, `CLIENT_URL=https://loyvanta.zeqhora.com`, `IMAGE_STORAGE=disabled`. Se reaplican en cada despliegue; para cambiarlas, editar el archivo (un cambio en el panel se pierde en el siguiente despliegue). Con `keep_vars: true`, `wrangler deploy` conserva las demás variables creadas en el panel. Opcionales (como variable en el panel): `CORS_ALLOWED_ORIGINS`, los límites `ASSISTANT_*`, `AUTH_RATE_WINDOW_MS`, `LOGIN_MAX_*`, `REGISTER_MAX_PER_IP`, `PURCHASE*`, `FRAUD_ALERT_*` y `LOYVANTA_STORAGE_URL/PUBLISHABLE_KEY/USER_ID`. El Worker solo pasa las claves de esa lista; `LOCAL_UPLOADS_PERSISTENT` nunca se pasa porque el disco del contenedor es efímero.

**`DATABASE_URL`**: pooler de sesión de Supabase (puerto 5432, no el 6543 de transacciones), usuario `loyvanta_api.<project-ref>`, `schema=loyvanta` y `sslmode=require`:
`postgresql://loyvanta_api.<project-ref>:<contraseña>@<host-del-pooler>:5432/postgres?schema=loyvanta&sslmode=require&connection_limit=2&pool_timeout=10`. La API rechaza cualquier otro login en producción. El límite de 5 conexiones de `loyvanta_api` se reparte entre las dos instancias: Prisma abre como máximo 2 por instancia (4 en total, una libre para diagnóstico). El Worker añade `connection_limit=2` y `pool_timeout=10` si faltan y responde 503 sin arrancar el contenedor si `connection_limit` no es 1 o 2.

**Dominio:** `api.loyvanta.com.mx` como dominio personalizado del Worker (descomentar `routes` en `wrangler.jsonc`; Cloudflare crea el registro DNS y el certificado). Después, desactivar `workers_dev` y apuntar `NEXT_PUBLIC_API_URL`, `EXPO_PUBLIC_API_URL` y el webhook de Stripe a ese origen. Comprobar `/health` y `/ready`.

**IP del cliente:** el Worker reemplaza `X-Forwarded-For` por `CF-Connecting-IP`; con el `trust proxy` = 1 actual de la API, `req.ip` es la IP real del cliente y los límites de inicio de sesión funcionan. Una petición sin `CF-Connecting-IP` válida recibe 400 (Cloudflare la fija en todo el tráfico de Internet), en vez de compartir un solo contador. Los límites en memoria son por instancia (detalle y cifras en el README del Worker).

**Apagado:** al reemplazar la imagen, el Worker envía SIGTERM al contenedor y espera hasta 10 s antes de destruirlo. Ante SIGTERM (o SIGINT) la API deja de aceptar conexiones, termina las peticiones en curso, cierra Prisma y sale; si tarda más de 8 s, sale forzada.

**Reversión:** en Workers & Pages → `loyvanta-api` → Deployments, elegir la versión anterior y «Rollback» (o `npx wrangler rollback`). La versión restaurada usa la referencia de imagen con la que se desplegó, y cada instancia reemplaza su contenedor en la siguiente petición. Para retirar el tráfico por completo, quitar el dominio personalizado o revertir el commit en `master`. Las migraciones de base de datos no se revierten con esto.

## Variables de producción

| Aplicación | Variable | Uso |
|---|---|---|
| API | `NODE_ENV=production` | Activa protecciones de producción. |
| API | `DATABASE_URL` | Login dedicado, SSL y esquema privado. |
| API | `JWT_SECRET` | Secreto aleatorio de al menos 32 caracteres. |
| API | `CLIENT_URL` | Origen HTTPS confirmado del portal web. |
| API | `CORS_ALLOWED_ORIGINS` | Orígenes adicionales HTTPS, separados por comas (opcional). |
| API | `PORT` | Puerto del servicio (Cloud Run lo fija en 8080; no definirlo a mano). |
| Web | `NEXT_PUBLIC_API_URL` | Origen HTTPS público del API, sin barra final para Pages. |
| Web | `LOYVANTA_STATIC_EXPORT=1` | Activa la exportación estática para Cloudflare Pages. |
| Web | `LOYVANTA_PUBLIC_RELEASE=1` | Opcional: marca como producción un build fuera de Cloudflare Pages (en Pages, `master` ya lo es). Con datos pendientes en el Aviso de privacidad, la publicación falla. |
| Web | `LOYVANTA_ALLOW_PENDING_PRIVACY` | No definir. `1` desactiva el bloqueo del Aviso de privacidad incompleto. |
| Móvil | `EXPO_PUBLIC_API_URL` | URL HTTPS pública del API. |
| API | `MERCADOPAGO_ACCESS_TOKEN` | Access token de producción de Mercado Pago (no configurar hasta activar el cobro a locatarios y plazas). Secreto. |
| API | `BUSINESS_BILLING` | `on` abre la contratación de Loyvanta Elite para locatarios y plazas. Sin definir u `off`: cerrada. |
| API | `BUSINESS_TERMS_VERSION` / `BUSINESS_TERMS_URL` | Versión y página (HTTPS) de las condiciones de contratación publicadas. Obligatorias con `BUSINESS_BILLING=on`. |
| API | `SMTP_URL` / `MAIL_FROM` | Servidor (`smtps://` o `smtp://` con STARTTLS) y remitente del correo saliente. Sin las dos no se envía nada. Obligatorias con `BUSINESS_BILLING=on`. `SMTP_URL` es un secreto. |
| API | `JOBS_SECRET` | Secreto de la tarea diaria que avisa las renovaciones. Obligatorio con `BUSINESS_BILLING=on`. |
| API | `MEMBER_NOTICE_VERSION` | Publica el aviso de privacidad para socios y abre el registro en la web. Debe ser la fecha del texto (`NOTICE_TEXT_VERSION` en `web/app/lib/memberNotice.ts`). Sin definir: cerrados. |
| API | `MEMBER_RETENTION` | `on` activa la eliminación por antigüedad de cuentas y preguntas de socios. Necesita correo y `JOBS_SECRET`. |
| API | `MERCADOPAGO_WEBHOOK_SECRET` | Clave secreta de las notificaciones (webhooks) de Mercado Pago; obligatoria si hay access token. Secreto. |
| API | `STRIPE_SECRET_KEY` / `STRIPE_WEBHOOK_SECRET` | No configurar todavía (el cobro a socios está cerrado). El webhook necesita los tres eventos de la sección de Stripe. Secretos. |

Stripe y el asistente permanecen deshabilitados mientras no existan claves configuradas de forma segura. Los proveedores de imágenes local y Supabase están implementados. Antes de usar el proveedor Supabase, completa la configuración y las pruebas reales de [Storage privado](infra/supabase/storage-setup.md). El frontend mantiene las URLs `/uploads/<nombre>` y nunca recibe credenciales de Storage.

## Aviso de privacidad para socios, registro en la web y conservación

La página `/aviso-de-privacidad/socios` y el registro `/miembro/registro` están construidos y **cerrados**. Su migración es la última de la lista de «Loyvanta Elite: cobro a locatarios y plazas» y va antes de desplegar esta versión de la API.

Para publicarlos, con autorización expresa del titular:

1. Texto revisado por una persona abogada. Si cambia, actualiza también `NOTICE_TEXT_VERSION` y publica la web.
2. La plaza no puede leer las preguntas al Asistente: el texto dice que solo ve totales. Comprueba que ese cambio ya está desplegado.
3. Prepara la web: quita `robots: { index: false }` de `web/app/aviso-de-privacidad/socios/page.tsx`, y actualiza `server/knowledge/faq-socios.md` (registro en la web, 18 años y eliminación tras 24 meses sin uso).
4. Define `MEMBER_NOTICE_VERSION` con esa misma fecha en Cloud Run, justo después de publicar la web. Desde ese momento la API exige a cada registro nuevo la versión del aviso y la confirmación de 18 años, y las guarda en `User`. Las versiones de la app anteriores a este cambio ya no podrán registrar cuentas: publica antes la nueva.
5. Enciende la conservación: con el correo y `JOBS_SECRET` configurados (pasos de Loyvanta Elite, punto 5), define `MEMBER_RETENTION=on` y crea otra tarea diaria igual a la de renovaciones con `/jobs/member-retention`. El plazo más corto del aviso es de 12 meses, así que nada vence antes de que la primera pregunta de un socio cumpla un año. Mientras esté apagada, la API lo recuerda al arrancar.

La tarea borra las preguntas de socios de más de 12 meses; avisa por correo a quien lleva 24 meses sin entrar, comprar ni hacer check-in, y 30 días después elimina la cuenta como en una baja. En los registros, `[conservacion]` marca lo que hay que revisar a mano: cobros anteriores sin cerrar (`needSupport`) y correos que ya no reciben mensajes (`undeliverable`), cuyas cuentas no se eliminan solas. Los socios de plazas que no están activas se saltan y, al reactivarse la plaza, el plazo del aviso empieza de nuevo.

Cambio de texto: con una versión nueva, los registros nuevos guardan esa versión. A quien ya tenía cuenta se le avisa aparte; todavía no hay un aviso dentro de la app.

## Loyvanta Elite: cobro a locatarios y plazas

> **Cobros apagados.** Los socios no pagan nada: la API rechaza con 410 cualquier pago nuevo de un socio (`server/src/lib/memberBilling.ts`). Quienes pagan son los locatarios y las plazas, y ese cobro solo se abre con `BUSINESS_BILLING=on` y las dos credenciales de Mercado Pago. Mientras no se active, los portales muestran los planes sin botón de pago.

Diseño y decisiones en [docs/adr-cobro-elite-negocios.md](docs/adr-cobro-elite-negocios.md). Los precios que se cobran están en `server/src/lib/businessPlans.ts`; no hay que crear planes en el panel de Mercado Pago.

**Antes de desplegar esta versión de la API**, aunque los cobros sigan apagados, aplica en orden las migraciones `infra/supabase/migrations-manual/20261226000000_business_subscriptions.sql`, `20261227000000_business_invoicing.sql`, `20261228000000_renewal_notices.sql`, `20261229000000_coupon_codes.sql`, `20261230000000_member_notice.sql` y `20261231000000_campaigns.sql` (rol `postgres`, primero en desarrollo y luego en producción) y comprueba con `dedicated-setup.py --verify`. `/ready` no responde bien si falta alguna.

**Campañas (`20261231000000_campaigns`):**

- Después del despliegue, cuando la versión anterior de la API ya no reciba tráfico, ejecuta lo siguiente (rol `postgres`) hasta que cambie 0 filas. La versión anterior entrega cupones sin sumarlos al contador que respeta el límite:

  ```sql
  UPDATE loyvanta."Promotion" p SET "claimed" = LEAST(r.total, COALESCE(p."maxClaims", r.total))
  FROM (SELECT "promotionId", count(*)::int AS total FROM loyvanta."PromotionRedemption" GROUP BY 1) r
  WHERE r."promotionId" = p."id" AND p."claimed" < LEAST(r.total, COALESCE(p."maxClaims", r.total));
  ```

- **Antes de volver a la versión anterior de la API**, pausa las promociones que esa versión no sabe filtrar (borradores, terminadas, programadas, agotadas o solo para algunos niveles). Si no, cualquier socio podría obtenerlas. Guarda los `id` que devuelve para reactivarlas al volver a esta versión, y ejecuta entonces también la consulta anterior:

  ```sql
  UPDATE loyvanta."Promotion" SET "active" = false
  WHERE "active" AND ("draft" OR "endedAt" IS NOT NULL OR "startsAt" > now() OR "maxClaims" IS NOT NULL OR "minTier" IS NOT NULL)
  RETURNING "id";
  ```

**Cupones:** desde esta versión el local valida un código, y las versiones anteriores de la app ya no pueden usar cupones (piden intentarlo de nuevo). Publica API y web juntas y, enseguida, la app; mientras tanto, el socio puede usar su cupón desde la web.

Para activar los cobros, con autorización expresa del titular:

1. En Mercado Pago Developers («Tus integraciones»), elegir la aplicación de Loyvanta y configurar los webhooks con la URL `<origen de la API>/webhooks/mercadopago` y los eventos `subscription_preapproval`, `subscription_authorized_payment`, `payment` (avisa de devoluciones) y el de contracargos (`chargebacks`), que quita el plan.
2. Probar antes con usuarios de prueba, en local, siguiendo [docs/operacion/prueba-mercado-pago.md](docs/operacion/prueba-mercado-pago.md): alta mensual y **anual** (12 meses; la documentación no indica un máximo de frecuencia), cobro, notificación, cancelación, devolución, y pago con un correo distinto al capturado (Mercado Pago lo rechaza).
3. Guardar `MERCADOPAGO_ACCESS_TOKEN` y `MERCADOPAGO_WEBHOOK_SECRET` como secretos de Cloud Run (pasos en [infra/gcp-cloud-run/README.md](infra/gcp-cloud-run/README.md)). Con solo una de las dos, o con una clave de menos de 16 caracteres, la API no arranca.
4. Publicar las condiciones de contratación, ya decididas y revisadas ([borrador y preguntas](docs/legal/16_CONDICIONES_ELITE_NEGOCIOS.md)), en una página con HTTPS y definir `BUSINESS_TERMS_VERSION` (por ejemplo `2027-01`) y `BUSINESS_TERMS_URL`. Sin las dos no se puede contratar, y la API de producción no arranca con `BUSINESS_BILLING=on`. Cada cambio de condiciones lleva una versión nueva y debe avisarse a quien ya contrató.
5. Encender el aviso por correo de cada renovación. Guardar como secretos de Cloud Run `SMTP_URL` (`smtps://usuario:clave@servidor:465`, con los caracteres especiales escapados con %XX) y `JOBS_SECRET` (32 caracteres o más, por ejemplo de `openssl rand -hex 32`, guardado con `printf '%s'` para que no lleve salto de línea: con uno, la API no arranca), y definir `MAIL_FROM` con una dirección de un dominio con SPF y DKIM. Cloud Run no permite el puerto 25. Después crear la tarea diaria:

   ```bash
   gcloud services enable cloudscheduler.googleapis.com
   read -rs JOBS_SECRET   # pégalo aquí: así no queda en el historial
   gcloud scheduler jobs create http loyvanta-avisos-renovacion \
     --location=us-east4 --schedule="0 9 * * *" --time-zone="America/Mexico_City" \
     --uri="<origen de la API>/jobs/renewal-notices" --http-method=POST \
     --headers="Authorization=Bearer ${JOBS_SECRET}" \
     --attempt-deadline=60s --max-retry-attempts=3 --min-backoff=20m
   unset JOBS_SECRET
   ```

   Quien pueda consultar la tarea en Google Cloud puede ver el secreto: solo permite pedir el envío de los avisos pendientes.

   La tarea reintenta, pero no avisa a nadie si falla. En Logging, crear una alerta de registros con `resource.type="cloud_scheduler_job" AND severity>=ERROR` y un canal de correo.

   Probarla con «Ejecutar ahora» y revisar en `/superadmin/facturacion`, «Próximas renovaciones», que no quede ningún aviso pendiente.
6. Avisar a los locatarios con anticipación: al abrir los cobros, los locales sin Plan Pro dejan de ver la recompra y las visitas por día de la semana.
7. Preparar para el mismo despliegue `server/knowledge/loyvanta-elite.md` («Cómo se contrata»), `server/knowledge/panel-comercio.md` (qué métricas son del Plan Pro) y los documentos legales que describan la contratación.
8. Definir `BUSINESS_BILLING=on` en el servicio. Para dejar de aceptar contrataciones, volver a `off`, sin quitar el correo ni la tarea diaria mientras quede algún plan vigente, porque se sigue renovando (todos los locales vuelven a ver las métricas del Plan Pro): lo ya contratado sigue pudiendo consultarse, cancelarse y recibir avisos. Un pago que alguien ya tenía abierto en Mercado Pago todavía puede completarse; para impedirlo, cancela en el panel de Mercado Pago las suscripciones pendientes.

**Facturas.** Loyvanta no emite el CFDI. La plataforma ve en `/superadmin/facturacion` los cobros por facturar con los datos fiscales de cada cliente, pulsa «Comprobar cobros en Mercado Pago», emite la factura en el portal del SAT o con su contador, la envía y registra el folio fiscal.

En los registros, `[elite-negocios]` marca lo que hay que revisar a mano: cobros que no se pudieron registrar para facturar, reembolsos rechazados, renovaciones que no se pudieron detener, avisos de cobro en suscripciones ya canceladas y avisos de renovación que no se pudieron enviar.

## Cobro a socios (cerrado): Mercado Pago y Stripe

Se conserva solo para atender lo que ya existiera; su precio de $230.84 MXN no está vigente. Diseño en [docs/adr-suscripciones-elite.md](docs/adr-suscripciones-elite.md).

### Stripe (opcional)

Stripe solo se activa con `STRIPE_SECRET_KEY` y `STRIPE_WEBHOOK_SECRET` en el almacén de secretos. Los cambios de los miembros que pagan con Stripe (renovaciones, cobros fallidos, cancelaciones) llegan por webhook, así que el endpoint es obligatorio:

1. En el panel de Stripe → **Developers → Webhooks** → «Add endpoint», URL `https://api.loyvanta.com.mx/subscription/webhook` (el mismo origen HTTPS de la API).
2. Suscribir **exactamente estos tres eventos**, todos necesarios:
   - `checkout.session.completed`: activa Elite al terminar el pago;
   - `customer.subscription.updated`: renovaciones, cobros fallidos (`past_due`) y cancelaciones programadas. Sin este evento, un miembro que renueva perdería Elite 3 días después de su fecha de renovación;
   - `customer.subscription.deleted`: fin de la suscripción.
3. Copiar el **Signing secret** (`whsec_…`) como `STRIPE_WEBHOOK_SECRET`. No guardarlo en el repositorio ni en registros.
4. En modo de prueba, enviar un evento de prueba de cada tipo desde el panel y comprobar que la API responde 200.

Como respaldo, `GET /member/elite` relee la suscripción en Stripe cuando la fecha de renovación ya pasó y no hay cancelación pendiente (como máximo una vez cada 30 segundos por miembro), pero eso solo ocurre cuando el miembro abre su membresía: no sustituye al webhook.

### Comprobación antes de cada despliegue

Ningún miembro con Elite activo debe quedar sin fecha de fin pagada: con la regla de `lib/elite.ts`, `ACTIVE` sin `subscriptionRenewsAt` no da Elite. Con una conexión de solo lectura:

```sql
SELECT count(*) FROM loyvanta."User" WHERE "subscriptionStatus"='ACTIVE' AND "subscriptionRenewsAt" IS NULL;
```

El resultado debe ser `0`. Si no lo es, resincronizar a esos miembros antes de desplegar (sin copiar correos ni otros datos personales a tickets o registros; trabajar solo con ids):

1. Obtener los ids: `SELECT id, "stripeSubscriptionId" FROM loyvanta."User" WHERE "subscriptionStatus"='ACTIVE' AND "subscriptionRenewsAt" IS NULL;` y, para Mercado Pago, la fila abierta de cada uno en `loyvanta."Subscription"` (`provider`, `providerSubscriptionId`).
2. **Stripe:** en el panel, abrir la suscripción y usar «Resend» sobre su último evento `customer.subscription.updated` (o reenviarlo con `stripe events resend <evt_id>`). La API relee la suscripción en Stripe y guarda la fecha de fin.
3. **Mercado Pago:** desde el panel de Webhooks, «Simular» una notificación `subscription_preapproval` con el `providerSubscriptionId` de la fila. La API relee la preapproval y guarda la fecha.
4. Repetir la consulta hasta que dé `0`. Si un miembro no tiene suscripción viva en el proveedor, el reenvío lo deja `CANCELED` o `PAST_DUE`, que es lo correcto. No editar a mano las columnas de Elite.

## Lista de verificación

- Storage: creación de buckets privados, identidad dedicada, políticas RLS y una carga/descarga real en ambiente de prueba. El bucket de promociones queda reservado para una futura carga específica; las rutas actuales de logo y portada utilizan el bucket de tiendas. La creación y la concesión de acceso no se automatizan con credenciales globales.

1. Dominio registrado y activo. Completar alta de correo y verificación del dominio; agregar los DNS del sitio/API cuando existan orígenes verificados. La titularidad registral de la marca debe verificarse por separado.
2. Desplegar la API en Google Cloud Run con `infra/gcp-cloud-run/setup.sh` según la sección «API en Google Cloud Run (plan actual)»; Cloudflare Containers y Render Free quedan solo como alternativas. El runtime de Supabase Edge Functions no equivale a un servidor Node permanente.
3. Verificar la línea base de migraciones y habilitar la cuenta de conexión aislada en el almacén de secretos.
4. Compilar y desplegar el API en un ambiente privado de prueba; comprobar `/health` y `/ready`.
5. Configurar y compilar el portal y app móvil apuntando a la URL HTTPS del API.
6. Crear el primer superadministrador con `npm run superadmin:create -- … --production` y, desde `/superadmin`, las plazas y sus cuentas de administración con credenciales únicas (no ejecutar el seed demo en la nube).
7. Probar sesiones, segregación de roles, registro de compras, puntos, cupones, carga de imágenes y que el pago de un socio responda 410 antes de abrir al público.
